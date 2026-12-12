import type {
	AppEditorState,
	EditorRunState,
	EditorRunStateUpdate,
} from "@/shared/api";
import {
	MESSAGE_FROM_PYTHON,
	MESSAGE_TO_PYTHON,
	type MessageFromPython,
	type MessageToPython,
	type PuzzleHandlerName,
	type StopSettings,
} from "@/shared/puzzle-types";
import type { MessageFromRunner, MessageToRunner } from "@/shared/puzzles";
import { Queue, type RecvQueue, type SendQueue } from "@/shared/queue";
import { delay } from "@/shared/util";
import { trackEvent } from "./analytics";
import { API_CLIENT, CLIENT_STATE } from "./api";

class EditorRunner {
	private worker: Worker;
	private fromPythonBuffer = new SharedArrayBuffer(0, {
		maxByteLength: 1024*1024*10,
	});
	private toPythonBuffer = new SharedArrayBuffer(0, {
		maxByteLength: 1024*1024*10,
	});
	private abort = new AbortController();
	private fromPython: RecvQueue<MessageFromPython> = new Queue(
		this.fromPythonBuffer,
		MESSAGE_FROM_PYTHON,
		this.abort.signal,
	);
	private toPython: SendQueue<MessageToPython> = new Queue(
		this.toPythonBuffer,
		MESSAGE_TO_PYTHON,
		this.abort.signal,
	);

	constructor(
		private readonly opt: Readonly<
			{
				update: (
					x: Partial<EditorRunState>
						| ((old: EditorRunState) => Partial<EditorRunState>),
				) => void;
				setSolved: () => void;
			}
		>,
	) {
		this.worker = new Worker(
			new URL("@/client/src/puzzle-worker.ts", import.meta.url),
			{ type: "module", name: "Puzzle runner" },
		);
		this.worker.onerror = (err: Event) => {
			console.error("Worker error", err);
			this.opt.update({
				error: err instanceof ErrorEvent ? err.message : "Unknown worker error",
				stopped: makeStoppedDone(),
			});
		};
		this.worker.onmessage = msg => {
			this.handleMessage(msg.data as MessageFromRunner);
		};
		this.worker.postMessage(
			{
				type: "setTrace",
				toPython: this.toPythonBuffer,
				fromPython: this.fromPythonBuffer,
			} satisfies MessageToRunner,
		);

		(async () => {
			while (!this.abort.signal.aborted) {
				const result = await this.fromPython.waitAsync();
				if (result == "aborted") return;
				for (const msg of result) {
					this.handleTraceMessage(msg);
				}
				// yield a bit in case we are inf looping...
				await delay(10);
			}
		})().catch((err: unknown) => {
			console.error(err);
			this.opt.update({
				error: err instanceof Error
					? err.message
					: "Unknown message loop error",
				stopped: makeStoppedDone(),
			});
		});
	}

	private handleTraceMessage(msg: MessageFromPython) {
		if (import.meta.env.DEV) {
			console.debug("trace message", msg);
		}

		if (msg.type == "print") {
			this.opt.update(old => ({
				console: [...old.console, { type: "pythonPrint", text: msg.text }],
			}));
		} else if (msg.type == "evalResult") {
			this.opt.update(old => ({
				console: [...old.console, { type: "pythonValue", value: msg.result }],
			}));
		} else if (msg.type == "progress") {
			this.opt.update(o => ({
				result: msg.result,
				lineStats: msg.lineStats,
				state: msg.state,
				progress: msg.value != null ? msg.value : o.progress,
			}));
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		} else if (msg.type == "stopped") {
			this.opt.update({
				stopped: {
					reason: msg.reason,
					info: msg.info,
					activeFrame: 0,
					when: new Date(),
				},
				state: msg.state,
				stopping: false,
			});
		} else {
			msg satisfies never;
		}
	}

	private handleMessage(msg: MessageFromRunner) {
		if (msg.type == "error") {
			this.opt.update({
				result: msg.result,
				error: msg.message,
				stopped: { ...makeStoppedDone() },
				state: msg.state,
				errorSeed: msg.seed,
			});
			return;
		}
		msg.type satisfies "done";
		this.opt.setSolved();
		this.opt.update({
			result: msg.result,
			stopped: { reason: "done", activeFrame: 0, when: new Date() },
			state: null,
			stopping: false,
		});
	}

	run(
		puzzle: PuzzleHandlerName,
		code: string,
		stopSettings: StopSettings,
		seed: number,
	) {
		trackEvent("level_start", { level_name: `run-${puzzle}` });
		this.worker.postMessage(
			{
				type: "run",
				code,
				puzzle,
				stopSettings,
				seed,
				// throw for nicer debugging
				raiseOnExecutionLimit: true,
			} satisfies MessageToRunner,
		);
	}

	setStopSettings(stopSettings: StopSettings) {
		void this.toPython.sendAsync({
			type: "stopSettings",
			settings: stopSettings,
		});
	}

	handleUpdate(
		update: Extract<
			EditorRunStateUpdate["update"],
			{ type: "continue" | "pause" | "step" | "setActiveFrame" | "eval" }
		>,
	) {
		if (update.type == "continue") {
			this.opt.update(() => ({ stopped: null }));
			void this.toPython.sendAsync({ type: "continue" });
		} else if (update.type == "setActiveFrame") {
			this.opt.update(old =>
				old.stopped
					? { stopped: { ...old.stopped, activeFrame: update.index } }
					: {}
			);
		} else if (update.type == "eval") {
			void this.toPython.sendAsync({ type: "eval", expr: update.expression });
			this.opt.update(old => ({
				console: [...old.console, { type: "user", text: update.expression }],
			}));
		} else if (update.type == "pause") {
			this.opt.update(() => ({ stopping: true }));
			void this.toPython.sendAsync({ type: "stop" });
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		} else if (update.type == "step") {
			this.opt.update(() => ({ stopping: true, stopped: null }));
			void this.toPython.sendAsync({ type: "step" });
		} else {
			update.type satisfies never;
		}
	}

	[Symbol.dispose]() {
		this.worker.terminate();
		this.abort.abort();
	}
}

const makeStoppedDone =
	() => ({
		reason: "done",
		when: new Date(),
		activeFrame: 0,
	} as const satisfies EditorRunState["stopped"]);

export class EditorRunners extends DisposableStack {
	private runners = new Map<string, EditorRunner>();
	private leaderboardSubmitting = false;

	constructor(
		private roomUpdater: (
			editorId: string,
			x: (x: AppEditorState) => Partial<AppEditorState>,
		) => void,
	) {
		super();

		this.defer(() => {
			this.runners.values().forEach(x => {
				x[Symbol.dispose]();
			});
		});

		this.defer(CLIENT_STATE.subscribe((state, old) => {
			const editors = state.active()?.state.editors;
			const oldEditors = old.active()?.state.editors;
			if (editors == null || editors == oldEditors) return;
			// eslint-disable-next-line local/unused-disposable
			for (const [id, runner] of this.runners) {
				const stopSettings = editors.get(id)?.stopSettings;
				if (
					!stopSettings || stopSettings == oldEditors?.get(id)?.stopSettings
				) continue;
				runner.setStopSettings(stopSettings);
			}
		}));
	}

	private remove(editorId: string) {
		this.runners.get(editorId)?.[Symbol.dispose]();
		this.runners.delete(editorId);
	}

	/** :/, i mean useaction is supposed to do this kinda, but not shared state */
	private async withSubmitting(editorId: string, f: () => Promise<void>) {
		if (this.leaderboardSubmitting) return;
		try {
			this.leaderboardSubmitting = true;
			await f();
		} catch (err: unknown) {
			this.roomUpdater(
				editorId,
				old => ({
					leaderboardSubmission: {
						type: "error",
						error: err instanceof Error ? err.message : "Unknown error",
						data: old.leaderboardSubmission?.data ?? null,
					},
				}),
			);
		} finally {
			this.leaderboardSubmitting = false;
		}
	}

	private updateLeaderboardRow(
		editorId: string,
		update: EditorRunStateUpdate["update"] & {
			type: "updateLeaderboardName" | "deleteLeaderboardRow";
		},
	) {
		const state = CLIENT_STATE.getState().active();
		const prevSubmission = state?.state.editors.get(editorId)
			?.leaderboardSubmission;
		if (prevSubmission?.data == null || prevSubmission.type == "deleted") {
			return;
		}

		const prev = prevSubmission.data;
		void this.withSubmitting(editorId, async () => {
			const name = update.type == "updateLeaderboardName"
				? update.name
				: prev.name;
			const deleteRow = update.type == "deleteLeaderboardRow";
			await API_CLIENT.call("updateLeaderboardRow", {
				...prev,
				name,
				deleteRow,
			});
			this.roomUpdater(
				editorId,
				() => ({
					leaderboardSubmission: {
						type: deleteRow ? "deleted" : "ok",
						data: { ...prev, name },
					},
				}),
			);
		});
	}

	private submitToLeaderboard(
		editorId: string,
		update: EditorRunStateUpdate["update"] & { type: "submitToLeaderboard" },
	) {
		const state = CLIENT_STATE.getState().active();
		const code = state?.state.editors.get(editorId)?.content;
		if (code == null) return;

		void this.withSubmitting(editorId, async () => {
			this.roomUpdater(
				editorId,
				old => ({
					leaderboardSubmission: {
						type: "submitting",
						data: old.leaderboardSubmission?.data ?? null,
					},
				}),
			);
			const res = await API_CLIENT.call("submit", {
				leaderboard: update.leaderboard,
				code,
				name: update.name,
			});
			this.roomUpdater(
				editorId,
				() => ({
					leaderboardSubmission: {
						type: "ok",
						data: { id: res.id, token: res.token, name: update.name },
					},
				}),
			);
		});
	}

	update({ update, editorId }: EditorRunStateUpdate) {
		const editor = CLIENT_STATE.getState().active()?.state.editors.get(
			editorId,
		);
		if (editor == null) {
			this.remove(editorId);
			return;
		}

		const copyStats = () => {
			this.roomUpdater(
				editorId,
				x =>
					x.runState?.result != null && x.runState.stopped?.reason == "done"
						? { lastResult: x.runState.result }
						: {},
			);
		};

		const setStopSettings = (x: Partial<StopSettings>) => {
			this.roomUpdater(
				editorId,
				old => ({ stopSettings: { ...old.stopSettings, ...x } }),
			);
		};

		if (
			update.type == "updateLeaderboardName"
			|| update.type == "deleteLeaderboardRow"
		) {
			this.updateLeaderboardRow(editorId, update);
		} else if (update.type == "submitToLeaderboard") {
			this.submitToLeaderboard(editorId, update);
		} else if (update.type == "setSeed") {
			this.roomUpdater(editorId, () => ({ seed: update.seed }));
		} else if (update.type == "setSlow") {
			setStopSettings({ slow: update.slow });
		} else if (update.type == "start") {
			copyStats();
			this.remove(editorId);
			// eslint-disable-next-line local/unused-disposable
			const runner = new EditorRunner({
				update: updater => {
					this.roomUpdater(editorId, old => {
						if (!old.runState) return {};
						const runState = {
							...old.runState,
							...typeof updater == "function" ? updater(old.runState) : updater,
						};
						if (runState.error != null) {
							this.remove(editorId);
						}
						return { runState };
					});
				},
				setSolved: () => {
					this.roomUpdater(editorId, x => {
						if (x.doneAt != null) return {};
						trackEvent("level_end", { level_name: editorId, success: true });
						return { solved: "solved", doneAt: new Date() };
					});
				},
			});

			this.runners.set(editorId, runner);
			this.roomUpdater(
				editorId,
				old => ({
					runState: {
						slowMode: false,
						stopping: false,
						started: new Date(),
						code: editor.content,
						console: old.runState?.console ?? [],
						result: old.runState?.result ?? null,
						stopped: null,
						error: null,
						errorSeed: null,
						lineStats: null,
						state: null,
					},
				}),
			);

			runner.run(
				update.puzzle,
				editor.content,
				editor.stopSettings,
				editor.seed ?? update.defaultSeed,
			);
		} else if (update.type == "stop") {
			copyStats();
			this.remove(editorId);
			this.roomUpdater(editorId, () => ({ runState: null, error: null }));
		} else {
			this.runners.get(editorId)?.handleUpdate(update);
		}
	}
}

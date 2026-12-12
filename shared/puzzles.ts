import z from "zod";
import { type MessageQueue, PocketPy } from "./pocketpy";
import {
	MESSAGE_FROM_PYTHON,
	MESSAGE_TO_PYTHON,
	PUZZLE_HANDLER_INFOS,
	type PuzzleHandler,
	type PuzzleHandlerName,
	type PuzzleTypes,
	type StopSettings,
} from "./puzzle-types";
import { Queue } from "./queue";
import * as switchPuzzle from "./switch";

const PUZZLE_HANDLERS = {
	"switch-starts-off": switchPuzzle.makeSimplePuzzle,
	"switch-starts-random": switchPuzzle.makeSimplePuzzle,
	"switch-uniform-small": switchPuzzle.makeSimplePuzzle,
	"switch-uniform-tristate": switchPuzzle.makeSimplePuzzle,
	"switch-uniform-random": switchPuzzle.makeSimplePuzzle,
	"switch-adversarial": switchPuzzle.makeAdversaryPuzzle,
} as const satisfies {
	[K in PuzzleHandlerName]: (
		type: K,
	) => PuzzleHandler<PuzzleTypes<K>["state"], PuzzleTypes<K>["result"]>;
};

export type MessageToRunner = Readonly<
	{
		type: "run";
		code: string;
		puzzle: PuzzleHandlerName;
		stopSettings: StopSettings | null;
		raiseOnExecutionLimit: boolean;
		seed: number;
	} | {
		type: "setTrace";
		toPython: SharedArrayBuffer;
		fromPython: SharedArrayBuffer;
	}
>;

export type MessageFromRunner = Readonly<
	{
		[K in PuzzleHandlerName]: {
			puzzle: K;
			result: z.input<typeof PUZZLE_HANDLER_INFOS[K]["result"]> | null;
		}
			& ({ type: "done" } | {
				type: "error";
				message: string;
				state: z.input<typeof PUZZLE_HANDLER_INFOS[K]["state"]> | null;
				seed: number;
			});
	}[PuzzleHandlerName]
>;

/** use parentport on nodejs */
export async function runPuzzleWorker(
	self: {
		postMessage: (x: unknown) => void;
		addEventListener: (
			ty: "message",
			listener: (x: { data: unknown }) => void,
		) => void;
	},
) {
	let queue: MessageQueue | null = null;
	const messages: MessageToRunner[] = [];
	// never aborted rn, its fine.
	const abort = new AbortController();
	let messageCallback = () => {};
	self.addEventListener("message", (msg: { data: unknown }) => {
		messages.push(msg.data as MessageToRunner);
		messageCallback();
	});

	while (true) {
		const msg = messages.shift();
		if (msg == null) {
			await new Promise<void>(res => {
				messageCallback = res;
			});
			continue;
		}

		if (msg.type == "setTrace") {
			queue = {
				fromPython: new Queue(
					msg.fromPython,
					MESSAGE_FROM_PYTHON,
					abort.signal,
				),
				toPython: new Queue(msg.toPython, MESSAGE_TO_PYTHON, abort.signal),
			};
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		} else if (msg.type == "run") {
			const lineStats = new Map<number, number>();

			const getState = () =>
				z.encode(PUZZLE_HANDLER_INFOS[msg.puzzle].state.nullable(), opt.state);

			const getResult = () =>
				PUZZLE_HANDLER_INFOS[msg.puzzle].result.nullable().encode(opt.result);

			const setProgress = (value: number | null) => {
				queue?.fromPython.sendSync({
					type: "progress",
					value,
					result: getResult(),
					state: getState(),
					lineStats,
				});
			};

			const executionLimit = PUZZLE_HANDLER_INFOS[msg.puzzle].limit;
			using pocketPy = await PocketPy.create({
				messageQueue: queue,
				stopSettings: msg.stopSettings,
				getState,
				lineStats,
				executionLimit,
				sendUpdate: () => {
					setProgress(null);
				},
				raiseOnExecutionLimit: msg.raiseOnExecutionLimit,
			});
			const opt: Parameters<
				PuzzleHandler<
					PuzzleTypes<PuzzleHandlerName>["state"],
					PuzzleTypes<PuzzleHandlerName>["result"]
				>
			>[0] = {
				py: pocketPy,
				result: null,
				setProgress,
				code: msg.code,
				seed: msg.seed,
				state: null,
			};
			try {
				await PUZZLE_HANDLERS[msg.puzzle](msg.puzzle as never)(opt as never);
				self.postMessage(
					{
						type: "done",
						puzzle: msg.puzzle,
						result: getResult(),
					} satisfies MessageFromRunner,
				);
			} catch (err) {
				console.error("Runner error", err);

				// crazy error message imma just patch it...
				let message = err instanceof Error
					? err.message
					: "Unknown runner error";
				if (
					err instanceof WebAssembly.RuntimeError
					&& err.message.startsWith("Aborted(Cannot enlarge memory arrays")
				) {
					message = `Out of memory: ${
						Math.floor(executionLimit.memoryLimitBytes/1024)
					} KB limit exceeded.`;
				}

				self.postMessage(
					{
						type: "error",
						message,
						state: getState() as unknown as never,
						result: getResult(),
						seed: opt.seed,
						puzzle: msg.puzzle,
					} satisfies MessageFromRunner,
				);
			}
		} else {
			msg satisfies never;
		}
	}
}

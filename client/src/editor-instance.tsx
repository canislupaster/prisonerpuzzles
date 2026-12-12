import type {
	AppEditorState,
	EditorRunState,
	EditorRunStateUpdate,
} from "@/shared/api";
import {
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import "./editor.css";
import {
	isPythonType,
	PUZZLE_HANDLER_INFOS,
	type PuzzleHandlerName,
	type PuzzleTypes,
	type PythonInfo,
	type PythonValue,
	type PythonValue as PythonValueType,
} from "@/shared/puzzle-types";
import { assertNotNull } from "@/shared/util";
import clsx from "clsx";
import {
	BanIcon,
	ChevronRightIcon,
	InfoIcon,
	Maximize2Icon,
	Minimize2Icon,
	PlayIcon,
	RabbitIcon,
	SendHorizontalIcon,
	SnailIcon,
	SquareIcon,
} from "lucide-preact";
import type { ComponentChildren } from "preact";
import { Fragment } from "preact/jsx-runtime";
import z from "zod";
import { useStore } from "zustand";
import { type Action, useAction } from "./action";
import { CLIENT_STATE, isLeader, useRoomUpdater } from "./api";
import checkImage from "./check.png";
import {
	EDITOR_EXPAND_CONTAINER as EDITOR_EXPAND_CONTAINER_CLASS,
	POINTER_CLASS,
} from "./constants";
import diceQuestionImage from "./dice-question.png";
import diceImage from "./dice.png";
import { EditorContext } from "./editor-provider";
import emptyImage from "./empty.png";
import { useFlagDefault } from "./flags";
import { GlitchText } from "./glitch-text";
import { PixelImageTransition } from "./pixel";
import { ExpandedEditorContext } from "./puzzle-outline";
import {
	FormatterContext,
	PythonValueView,
	PythonWithOpen,
	showPythonValue,
	useOpenState,
} from "./python-values";
import {
	Button,
	ButtonRow,
	type ButtonRowAction,
	CARD_TITLE_CLASS,
	Collapse,
	DisableAnimationContext,
	ErrorAlert,
	ExpandedStepForwardIcon,
	Input,
	LABEL_CLASS,
	LoadingAnimation,
	Tooltip,
	UNDERLINED_LINK,
	useChangedValue,
	useLastValue,
} from "./ui";

type StoppedWithInfo = EditorRunState["stopped"] & { info: PythonInfo };

function EditorVariables(
	{ stopped, setFrame }: {
		stopped: StoppedWithInfo;
		setFrame: (x: number) => void;
	},
) {
	const open = useOpenState();
	const frames = stopped.info.frames;
	const frame = stopped.info.frames[stopped.activeFrame];
	const exceptions = (frame?.exceptions ?? []).filter(x =>
		isPythonType(x, "error")
	);
	const filter = (x: ReadonlyMap<string, PythonValueType> | undefined) => {
		const ret = new Map(
			x
				? x.entries().filter(([k, v]) =>
					!["__name__", "__package__"].includes(k) && showPythonValue(v)
				)
				: [],
		);
		return ret.size > 0 ? ret : null;
	};
	const locals = useMemo(() => filter(frame?.values), [frame?.values]);
	const globals = useMemo(() => filter(stopped.info.globals), [
		stopped.info.globals,
	]);
	return (
		// yeah its same height constraint but works thru collapse
		<div className="flex max-h-70 max-w-xs flex-col border-l border-subtle bg-nearblack">
			<div className="max-h-12 shrink-0 overflow-y-auto">
				{exceptions.map((exc, i) => (
					// eslint-disable-next-line @eslint-react/no-array-index-key
					<div key={i}
						className="border-2 border-red-500 bg-red-500/20 p-1 px-3 not-first:-mt-0.5">
						<h4 className="-mb-1 text-xl font-bold">{exc.name}</h4>
						<p>{exc.message}</p>
					</div>
				))}
			</div>

			<div className="grow overflow-auto p-2 whitespace-pre">
				{locals && (
					<>
						<h4 className={LABEL_CLASS}>Local variables</h4>
						{[...locals.entries()].map(([k, v]) => (
							<div key={k}>
								<PythonValueView open={open.get(stopped.activeFrame).get(k)}
									value={v} name={k} />
							</div>
						))}
					</>
				)}
				{globals && (
					<>
						<h4 className={LABEL_CLASS}>Global variables</h4>
						{[...globals.entries()].map(([k, v]) => (
							<div key={k}>
								<PythonValueView open={open.get(stopped.activeFrame).get(k)}
									value={v} name={k} />
							</div>
						))}
					</>
				)}
				{!globals && !locals && (
					<>
						<h4 className={clsx(LABEL_CLASS, "mx-auto p-2")}>
							No variables in scope
						</h4>
						<img src={emptyImage} alt="There’s nothing here"
							className="mx-auto mb-2 h-20 opacity-75" />
					</>
				)}
			</div>

			<div className="min-h-10 min-w-50 shrink-[0.8] items-stretch overflow-y-auto border-t border-subtle/50">
				{frames.map((f, i) => (
					<button className={clsx(
						i == stopped.activeFrame
							? "bg-accent/10"
							: "bg-[linear-gradient(var(--color-darkaccent),var(--color-darkaccent))] bg-size-[100%_0%] bg-bottom bg-no-repeat -outline-offset-2 outline-accent duration-200 ease-[cubic-bezier(.22,1,.36,1)] hover:bg-size-[100%_100%] focus-visible:bg-size-[100%_100%] active:outline-2 motion-reduce:transition-none",
						"-mt-0.5 grid w-full grid-cols-[1fr_auto_1fr] border-t border-subtle/50",
					)} disabled={i == stopped.activeFrame} // eslint-disable-next-line @eslint-react/no-array-index-key
						key={i} onClick={() => {
						setFrame(i);
					}}>
						<ChevronRightIcon
							className={clsx(
								i == stopped.activeFrame ? "opacity-100" : "opacity-0",
								"basis-5 stroke-subtle transition-opacity",
							)} />
						<span>{f.name} (line {f.line})</span>
						<div className="basis-5" />
					</button>
				))}
			</div>
		</div>
	);
}

function EditorConsole(
	{ console, evaluate, disabled }: {
		console: EditorRunState["console"];
		evaluate: (x: string) => void;
		disabled?: boolean;
	},
) {
	const [expr, setExpr] = useState("");
	const history = console.filter(x => x.type == "user");
	const [historyExpr, setHistoryExpr] = useState(0);
	const realExpr = historyExpr == 0
		? expr
		: (history.at(-historyExpr)?.text ?? expr);

	const consoleRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = consoleRef.current;
		if (element) element.scrollTop = element.scrollHeight;
	}, [console.length]);

	return (
		<fieldset disabled={disabled}
			className="flex max-h-70 flex-col items-stretch px-2">
			<div ref={consoleRef} className="grow overflow-auto">
				<div
					className={clsx("w-0 whitespace-pre", console.length > 0 && "pt-2")}>
					{console.map((v, i) => (
						// eslint-disable-next-line @eslint-react/no-array-index-key
						<Fragment key={i}>
							<span className="font-bold text-mid">
								{{
									user: "In: ",
									pythonPrint: "Out: ",
									pythonValue: "Out: ",
								}[v.type]}
							</span>
							{v.type == "user"
								? <span className="text-subtle">{v.text}</span>
								: v.type == "pythonPrint"
								? (
									<span className="text-mid">
										{v.text.endsWith("\n") ? v.text.slice(0, -1) : v.text}
									</span>
								)
								: <PythonWithOpen value={v.value} />}
							<br />
						</Fragment>
					))}
				</div>
			</div>
			<form className="flex items-stretch gap-2 py-2 pr-1" onSubmit={ev => {
				ev.preventDefault();
				if (realExpr.length > 0) {
					evaluate(realExpr);
					setExpr("");
					setHistoryExpr(0);
				}
			}}>
				<ChevronRightIcon className="-mr-1 size-7 self-center" />
				<Input autocomplete="off" onKeyDown={(event: KeyboardEvent) => {
					if (event.isComposing) return;
					if (event.key == "ArrowUp") {
						event.preventDefault();
						setHistoryExpr(index => Math.min(index+1, history.length));
					} else if (event.key == "ArrowDown") {
						event.preventDefault();
						setHistoryExpr(index => Math.max(index-1, 0));
					}
				}} name="expression" value={realExpr} onInput={ev => {
					setExpr(ev.currentTarget.value);
					setHistoryExpr(0);
				}} />
				<Button type="submit" icon={SendHorizontalIcon} />
			</form>
		</fieldset>
	);
}

type RunUpdater = Action<
	(x: EditorRunStateUpdate["update"]) => Promise<boolean>
>;

type RenderProps<K extends PuzzleHandlerName> = {
	renderState?: (
		props: { state: PuzzleTypes<K>["state"]; runState: EditorRunState | null },
	) => ComponentChildren;
	renderResult?: (
		props: {
			result: PuzzleTypes<K>["result"];
			oldResult: PuzzleTypes<K>["result"] | null;
			runState: EditorRunState | null;
		},
	) => ComponentChildren;
};

function EditorToolbarButtons(
	{ state: editorState, puzzle, defaultSeed, update }: {
		state: AppEditorState | null | undefined;
		defaultSeed: number;
		puzzle: PuzzleHandlerName;
		update: RunUpdater;
	},
) {
	const state = editorState?.runState;
	const actions = [{
		icon: PlayIcon,
		size: 28,
		action: state == null || state.stopped?.reason == "done"
			? { type: "start", puzzle, defaultSeed }
			: state.stopped != null
			? { type: "continue" }
			: null,
		tip: "Run code until completion or the next breakpoint",
		className: "text-green-400",
		key: "start",
	}, {
		icon: ExpandedStepForwardIcon,
		action: state?.stopped != null && state.stopped.reason != "done"
			? { type: "step" }
			: null,
		className: "text-green-400",
		tip: "Step line-by-line",
		key: "step",
		size: 25,
	}, {
		icon: state?.stopped != null ? BanIcon : SquareIcon,
		action: state?.stopped == null && state != null && !state.stopping
			? { type: "pause" }
			: state != null
			? { type: "stop" }
			: null,
		className: "text-red-400",
		stroke: true,
		tip: "Stop running",
		key: "stop",
		size: 25,
	}, {
		icon: editorState?.stopSettings.slow == true ? SnailIcon : RabbitIcon,
		stroke: true,
		tip: `${
			editorState?.stopSettings.slow == true ? "Speed up" : "Slow down"
		} execution.`,
		action: {
			type: "setSlow",
			slow: !(editorState?.stopSettings.slow ?? false),
		},
		className: editorState?.stopSettings.slow == true
			? "text-green-400"
			: "text-amber-400",
		key: "slow",
		size: 25,
	}] satisfies ButtonRowAction<EditorRunStateUpdate["update"]>[];

	const seed = useChangedValue(
		(editorState?.seed ?? defaultSeed).toString(),
		seed => {
			update.start({ type: "setSeed", seed: Number.parseInt(seed, 10) });
		},
	);

	return (
		<>
			<label className="group flex items-center gap-1.5">
				<Tooltip
					tooltip="Tests are randomly generated with consecutive seeds starting from this number."
					className="inline-flex h-full items-center">
					<img src={diceImage} alt="RNG seed"
						className="opacity-70 group-hover:hidden" />
					<img src={diceQuestionImage} alt="RNG seed"
						className="hidden group-hover:block" />
				</Tooltip>

				<Input name="seed" fillHeight value={seed.value} onInput={x => {
					seed.set(x.currentTarget.value, {
						commit: Number.isSafeInteger(
							Number.parseInt(x.currentTarget.value, 10),
						),
					});
				}} type="number" step={1} onBlur={seed.reset}
					className="max-w-20 border-subtle pr-1 pl-2" />
			</label>

			<ButtonRow actions={actions} run={update.start} />
		</>
	);
}

function EditorHeader<K extends PuzzleHandlerName>(
	{
		state: editorState,
		lastState,
		result,
		oldResult,
		renderResult,
		renderState,
	}: {
		state: AppEditorState | null | undefined;
		lastState: PuzzleTypes<K>["state"] | null;
		oldResult: PuzzleTypes<K>["result"] | null;
		result: PuzzleTypes<K>["result"] | null;
	} & RenderProps<K>,
) {
	const state = editorState?.runState;
	const exception = state?.stopped?.info?.frames[0]?.exceptions[0];

	const lastStopped = useLastValue(state?.stopped ?? null);

	const renderedResult = result != null
		? renderResult?.({ result, oldResult, runState: state ?? null })
		: null;
	const renderedState = lastState != null
		? renderState?.({ state: lastState, runState: state ?? null })
		: null;
	const showResults = state?.state != null && renderedState != null
		|| renderedResult != null;

	return (
		<>
			{editorState?.solved == "solved" && (
				<Collapse
					open={!state || !lastStopped
						|| lastStopped.reason == "done" && state.error == null}>
					<div
						className={clsx(
							"flex animate-[glitch_backwards_.5s_steps(1)] items-center justify-center gap-4 border-b p-2 py-4 font-display text-3xl transition-transform",
							showResults
								? "translate-y-2 border-transparent"
								: "border-subtle",
						)}
						key={lastStopped?.when}>
						<div className="mb-1 size-10 animate-fade-in">
							<PixelImageTransition src={checkImage} color scale={.8}
								decay={300} />
						</div>
						<GlitchText text="ACCEPTED" canvasClassName="-translate-y-px" />
					</div>
				</Collapse>
			)}
			<Collapse open={showResults}>
				<div className="flex flex-col gap-2 border-b border-subtle p-1 px-2 pb-2 text-md text-mid">
					{renderedResult}
					<Collapse open={state?.state != null && renderedState != null}
						className={clsx(
							state?.state != null && state.stopped == null && "delay-500",
						)}>
						{renderedState}
					</Collapse>
				</div>
			</Collapse>
			<Collapse open={state?.stopped != null}>
				<div className="flex border-b border-subtle bg-nearblack p-1 px-2 text-md text-mid">
					{state?.stopped
						&& `${
							((state.stopped.when.getTime()-state.started.getTime())/1000)
								.toFixed(2)
						}s elapsed`}
					{state?.stopped && (
						<>
							<span className="mx-2 my-1 w-0.5 self-stretch bg-subtle" />
							{{
								breakpoint: "Breakpoint hit",
								stop: "Paused",
								exception: `${
									isPythonType(exception, "error")
										? exception.name
										: "Exception"
								} raised`,
								done: "Finished",
							}[state.stopped.reason]}
						</>
					)}
					<span className="mx-2 my-1 w-0.5 self-stretch bg-subtle" />
					<span>(stop debugging to edit)</span>
				</div>
			</Collapse>
		</>
	);
}

function BaseEditor(
	{
		id,
		name,
		initialContent,
		stubs,
		header,
		toolbar,
		footer,
		readonly = false,
		stopReadonly,
		className,
	}: {
		id: string;
		name: string;
		initialContent: readonly string[];
		stubs?: readonly string[];
		toolbar?: ComponentChildren;
		header?: ComponentChildren;
		footer?: ComponentChildren;
		stopReadonly?: () => void;
		readonly?: boolean;
		className?: string;
	},
) {
	const rootRef = useRef<HTMLDivElement>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const topRef = useRef<HTMLDivElement>(null);
	const editorContext = useContext(EditorContext)?.editor;
	const editorState = useStore(
		CLIENT_STATE,
		x => x.active()?.state.editors.get(id),
	);

	const content = [...stubs ?? [], ...initialContent].join("\n");
	const getView = useCallback(() => {
		if (!editorContext) return null;
		editorContext.names.set(id, name);
		const view = editorContext.get(id, {
			initialContent: content,
			stubLines: stubs?.length ?? 0,
			readonly,
		});
		return view ? { view, editor: editorContext } : null;
	}, [editorContext, id, name, content, stubs?.length, readonly]);

	useEffect(() => {
		if (!rootRef.current || !editorContext) return;
		const x = getView();
		if (!x) return;

		const subscription = CLIENT_STATE.subscribe(
			x => x.active()?.state.memberInfo,
			members => {
				// trigger on any member info change so new players get cursors... sneaky
				const clientId = CLIENT_STATE.getState().room?.clientId;
				x.editor.setMembers(
					id,
					[...members ?? []].map(([memberId, x]) =>
						x.activeEditor == id ? [memberId, x] as const : null
					).filter(x => x != null).filter(([id]) => id != clientId),
				);
			},
			{ fireImmediately: true },
		);

		rootRef.current.replaceChildren(x.view.dom);
		return () => {
			subscription();
			x.view.dom.remove();
		};
	}, [editorContext, getView, id]);

	const runState = editorState?.runState;
	const lastStoppedLineRef = useRef<number | null>(null);
	const leader = useStore(CLIENT_STATE, x => {
		const room = x.active();
		return room != null && isLeader(room);
	});
	const lastShouldDispatchRef = useRef(false);
	useEffect(() => {
		const x = getView();
		if (!x) return;

		// i mean if leader changes we're already fucked w.r.t. code execution...
		const shouldDispatch = runState != null && leader;
		if (!lastShouldDispatchRef.current && shouldDispatch) {
			x.view.dispatch({
				filter: false,
				changes: [{
					from: 0,
					to: x.view.state.doc.length,
					insert: runState.code,
				}],
				selection: x.view.state.selection.map(
					x.view.state.changes({
						from: Math.min(runState.code.length, x.view.state.doc.length),
						to: x.view.state.doc.length,
					}).desc,
				),
			});
		}
		lastShouldDispatchRef.current = shouldDispatch;

		const stoppedLine =
			runState?.stopped?.info?.frames[runState.stopped.activeFrame]?.line
				?? null;
		const scrollToLine =
			stoppedLine != null && lastStoppedLineRef.current != stoppedLine
				? [
					x.editor.scrollIntoViewEffect(
						x.view.state.doc.line(stoppedLine).from,
					),
				]
				: [];
		lastStoppedLineRef.current = stoppedLine;

		const effect = x.editor.setEditorRunStateEffect.of(runState ?? null);
		x.view.dispatch({ effects: [effect, ...scrollToLine] });
	}, [getView, leader, runState]);

	const readonlyMessage = runState != null
		? "debug"
		: readonly
		? "readonly"
		: null;
	const tipRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const root = rootRef.current;
		const tip = tipRef.current;
		if (!root || !tip || readonlyMessage == null) return;

		let timeout: ReturnType<typeof setTimeout> | null = null;
		const animClass = "animate-[glitch_backwards_.3s_steps(1)]";
		const show = (ev: PointerEvent | KeyboardEvent) => {
			if (timeout != null) clearTimeout(timeout);

			if (
				ev instanceof KeyboardEvent && ev.key == "Escape"
				&& stopReadonly != null
			) {
				stopReadonly();
				return;
			}

			timeout = setTimeout(() => {
				tip.style.opacity = "80%";
				tip.classList.add(animClass);
			}, ev instanceof KeyboardEvent ? 0 : 1000);
		};
		const hide = () => {
			if (timeout != null) clearTimeout(timeout);
			tip.style.opacity = "0";
			tip.classList.remove(animClass);
		};
		root.addEventListener("pointerenter", show);
		root.addEventListener("keydown", show);
		root.addEventListener("pointerleave", hide);
		return () => {
			hide();
			root.removeEventListener("keydown", show);
			root.removeEventListener("pointerenter", show);
			root.removeEventListener("pointerleave", hide);
		};
	}, [editorContext, readonlyMessage, stopReadonly]);

	// yeah this isnt shared
	const [expanded, setExpanded] = useFlagDefault(
		"editors-expanded",
		z.boolean(),
		false,
	);
	const ctx = useContext(ExpandedEditorContext);
	const disableAnimation = useContext(DisableAnimationContext);
	useEffect(() => {
		const container = containerRef.current;
		if (!container || disableAnimation) return;
		const el: HTMLDivElement | null = container.closest(
			`.${EDITOR_EXPAND_CONTAINER_CLASS}`,
		);

		let anim: Animation | undefined;
		let prevWidth: number | undefined;
		const r = () => {
			if (el && prevWidth == el.offsetWidth) {
				return;
			}
			prevWidth = el?.offsetWidth;

			anim?.commitStyles();
			anim?.cancel();

			const oldWidth = getComputedStyle(container).width;
			const oldMarginLeft = getComputedStyle(container).marginLeft;
			let newWidth, newMarginLeft;
			if (expanded && el) {
				let l = 0, e: Element | null = container;
				while (e != el.offsetParent && e instanceof HTMLElement) {
					l += e.offsetLeft;
					e = e.offsetParent;
				}
				container.style.marginLeft = newMarginLeft = `${
					el.offsetLeft-l+Number.parseFloat(oldMarginLeft)
				}px`;
				newWidth = container.style.width = `${el.offsetWidth}px`;
			} else {
				container.style.width = "";
				container.style.marginLeft = "0";
				newWidth = getComputedStyle(container).width;
				newMarginLeft = "0";
			}

			anim = container.animate([
				{ width: oldWidth, marginLeft: oldMarginLeft },
				{ width: newWidth, marginLeft: newMarginLeft },
			], { duration: 200, easing: "ease-out", fill: "backwards" });
		};

		r();
		if (expanded && el) {
			const obs = new ResizeObserver(r);
			obs.observe(el);

			const top = assertNotNull(
				topRef.current,
				"editor exists but top does not",
			);

			ctx.cb(top, true);
			return () => {
				ctx.cb(top, false);

				obs.disconnect();
			};
		}
	}, [ctx, disableAnimation, expanded]);

	return (
		<div
			className={clsx(
				"border border-subtle transition-colors has-[.cm-focused]:border-accent",
				"duration-200 not-lg:ml-0! not-lg:w-auto!",
				POINTER_CLASS,
				className,
			)}
			id={id}
			ref={containerRef}>
			{/* used for intersection test */}
			<div ref={topRef} className="w-full" />
			<div
				className={clsx(
					"flex flex-col items-center justify-between gap-0.5 border-b border-subtle p-0.5 pt-1.5 pb-2 md:flex-row md:gap-1 md:py-0.5",
					"min-h-12 pl-3 lg:pl-2",
					POINTER_CLASS,
				)}>
				<div className="flex items-center gap-3">
					<Button icon={expanded ? Minimize2Icon : Maximize2Icon}
						onClick={() => {
							setExpanded(!expanded);
						}}
						className="h-8 opacity-50 transition-opacity not-lg:hidden! hover:opacity-100" />
					<h2 className={CARD_TITLE_CLASS}>{name}</h2>
				</div>
				{toolbar != null && (
					<div className="flex min-h-11 flex-row items-stretch gap-1 p-1">
						{toolbar}
					</div>
				)}
			</div>

			{header}

			<div className="base-editor relative" data-editor-id={id}
				data-readonly={readonlyMessage != null}>
				{!editorContext
					? (
						<div className="my-4 flex flex-col items-center">
							<LoadingAnimation className="size-18" />
							<p>Loading editor…</p>
						</div>
					)
					: <div ref={rootRef} className="min-w-0 shrink-0" />}
				<div
					className="absolute inset-x-0 bottom-0 flex items-end gap-2 bg-black p-2 pl-4 opacity-0 transition-opacity"
					inert
					ref={tipRef}>
					<InfoIcon />
					This editor is readonly.
					{readonlyMessage == "debug" && (
						<>
							{" "}Stop running to edit.
							<span className="inline-block -translate-y-1 border-[1px] px-0.5 pl-1 font-display text-xs shadow-[1px_1px_white]">
								ESC
							</span>
						</>
					)}
				</div>
			</div>

			{footer}
		</div>
	);
}

export function EditorInstance<K extends PuzzleHandlerName>(
	{
		id,
		name,
		puzzle,
		renderState,
		defaultSeed,
		renderResult,
		className,
		formatter,
		...baseProps
	}: {
		id: string;
		name: string;
		puzzle: K;
		formatter?: (
			opt: {
				state: PuzzleTypes<K>["state"];
				runState: EditorRunState | null;
				value: PythonValue;
			},
		) => ComponentChildren;
		initialContent: readonly string[];
		stubs?: readonly string[];
		defaultSeed: number;
		className?: string;
	} & RenderProps<K>,
) {
	const editorState = useStore(
		CLIENT_STATE,
		x => x.active()?.state.editors.get(id),
	);
	const updater = useRoomUpdater({ queue: true });
	const start = updater.start;
	const editor = useContext(EditorContext)?.editor;
	const runAction = useAction(
		async (update: EditorRunStateUpdate["update"]) => {
			if (
				update.type == "start" || update.type == "continue"
				|| update.type == "step"
			) {
				if (!editor) return;
				editor.updateFromEditor();
			}
			start({ type: "runUpdate", editorId: id, update });
			return;
		},
		{ queue: true },
	);
	const startRunUpdate = runAction.start;
	const runUpdater = {
		...updater,
		start: startRunUpdate,
		loading: updater.loading || runAction.loading,
		error: runAction.error ?? updater.error,
	} satisfies RunUpdater;

	const runState = editorState?.runState;
	const lastStopped = useLastValue(
		useMemo(() =>
			runState?.stopped?.info
				? { ...runState.stopped, info: runState.stopped.info }
				: null, [runState?.stopped]),
	);
	const lastState = useLastValue(runState?.state ?? null);
	const lastDecodedState = useMemo(
		() =>
			lastState != null
				? PUZZLE_HANDLER_INFOS[puzzle].state.decode(
					lastState as never,
				) as PuzzleTypes<K>["state"]
				: null,
		[lastState, puzzle],
	);

	const lastResult = useLastValue(
		runState?.result ?? editorState?.lastResult ?? null,
	);
	const decodedResult = useMemo(
		() =>
			lastResult != null
				? PUZZLE_HANDLER_INFOS[puzzle].result.decode(
					lastResult as never,
				) as PuzzleTypes<K>["result"]
				: null,
		[lastResult, puzzle],
	);
	const oldResult = useMemo(
		() =>
			editorState?.lastResult != null
				? PUZZLE_HANDLER_INFOS[puzzle].result.decode(
					editorState.lastResult as never,
				) as PuzzleTypes<K>["result"]
				: null,
		[editorState?.lastResult, puzzle],
	);

	return (
		<BaseEditor {...baseProps} name={name} className={className} id={id}
			toolbar={
				<EditorToolbarButtons state={editorState} update={runUpdater}
					puzzle={puzzle} defaultSeed={defaultSeed} />
			} stopReadonly={useCallback(() => {
				startRunUpdate({ type: "stop" });
			}, [startRunUpdate])}
			header={
				<EditorHeader state={editorState} renderResult={renderResult}
					renderState={renderState} lastState={lastDecodedState}
					oldResult={oldResult} result={decodedResult} />
			} footer={
			<Collapse open={runState != null}>
				<div className="px-2">
					<ErrorAlert title="Runner error" className="col-span-full">
						{runState?.error != null && (
							<>
								<p className="mb-1 whitespace-pre">{runState.error}</p>
								<Collapse
									open={runState.errorSeed != null
										&& runState.errorSeed != editorState?.seed}>
									{runState.errorSeed != null && (
										<div>
											Seed: <b>{runState.errorSeed}</b>.{" "}
											<button className={UNDERLINED_LINK}
												disabled={runUpdater.loading} onClick={() => {
												if (runState.errorSeed != null) {
													runUpdater.start({
														type: "setSeed",
														seed: runState.errorSeed,
													});
												}
											}}>
												Use seed
											</button>
										</div>
									)}
								</Collapse>
							</>
						)}
					</ErrorAlert>
				</div>
				{runState?.progress != null && (
					<div className="relative m-2 mt-1 h-5 bg-sky-200/10"
						style={{ "--progress": `${runState.progress*100}%` }}>
						<div className="absolute inset-y-0 left-0 bg-accent"
							style={{ width: "var(--progress)" }} />
						<h4
							className={clsx(
								CARD_TITLE_CLASS,
								"absolute inset-x-0 top-1/2 -translate-y-1/2 bg-clip-text pr-1 text-right text-xl text-transparent",
							)}
							style={{
								backgroundImage:
									"linear-gradient(to right, var(--color-nearblack) var(--progress), var(--color-offwhite) var(--progress))",
							}}>
							{Math.round(runState.progress*100)}%
						</h4>
					</div>
				)}
				<Collapse
					open={runState?.stopped?.reason != "done"
						|| runState.console.length > 0}>
					<FormatterContext.Provider
						value={formatter != null && runState != null
								&& lastDecodedState != null
							? (value =>
								formatter({ state: lastDecodedState, runState, value }))
							: undefined}>
						<div className="grid grid-cols-[1fr_auto] border-t border-subtle bg-nearblack">
							{runState?.console != null && (
								<EditorConsole disabled={runState.stopped?.reason == "done"}
									console={runState.console} evaluate={expression => {
									runUpdater.start({ type: "eval", expression });
								}} />
							)}
							{runState?.stopped?.reason != "done" && (
								<Collapse horizontal
									open={lastStopped?.info == runState?.stopped?.info
										&& lastStopped != null}>
									{lastStopped && (
										<EditorVariables stopped={lastStopped} setFrame={index => {
											runUpdater.start({ type: "setActiveFrame", index });
										}} />
									)}
								</Collapse>
							)}
						</div>
					</FormatterContext.Provider>
				</Collapse>
			</Collapse>
		} />
	);
}

export function SolutionInstance(
	{ name, className, ...baseProps }: {
		id: string;
		name: string;
		initialContent: readonly string[];
		stubs?: readonly string[];
		className?: string;
	},
) {
	return (
		<BaseEditor {...baseProps} name={name} readonly className={className} />
	);
}

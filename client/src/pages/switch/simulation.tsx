import { CLIENT_STATE, isLeader } from "@/client/src/api";
import { POINTER_CLASS } from "@/client/src/constants";
import { EditorStats, fillPoints, quadFit } from "@/client/src/editor-stats";
import { useFlag } from "@/client/src/flags";
import {
	Button,
	ButtonRow,
	type ButtonRowAction,
	CARD_TITLE_CLASS,
	Collapse,
	Katex,
	LABEL_CLASS,
	SMALL_EMPHASIS_CLASS,
} from "@/client/src/ui";
import {
	SIMPLE_SWITCH_STATE,
	type SingleStats,
	Stats,
	SWITCH_RESULT,
} from "@/shared/puzzle-types";
import { assertNotNull, fill } from "@/shared/util";
import clsx from "clsx";
import {
	BanIcon,
	ChevronsLeftIcon,
	ChevronsRightIcon,
	PlayIcon,
	SquareIcon,
} from "lucide-preact";
import { useCallback, useEffect } from "preact/hooks";
import z from "zod";
import { useStore } from "zustand";
import { SimpleSwitchState } from "./simple-state";

const MAX_SPEED = 6;
const DEFAULT_SPEED = 4;
const COUNTS = fill(10, i => 5*(i+1));
const STATE = SIMPLE_SWITCH_STATE.and(
	z.object({
		state: z.boolean(),
		steps: z.int(),
		count: z.int(),
		totalSteps: z.int(),
		stats: SWITCH_RESULT,
	}),
);

type Action = "start" | "faster" | "slower" | "pause" | "close";

function createState() {
	const count = assertNotNull(
		COUNTS[Math.floor(Math.random()*COUNTS.length)],
		"counts nonempty",
	);
	const id = Math.floor(Math.random()*count);
	return {
		id,
		n: count,
		state: false,
		visited: fill(count, i => i == 0),
		steps: 0,
		count: 1,
	} as const satisfies Omit<z.infer<typeof STATE>, "totalSteps" | "stats">;
}

export function Simulation() {
	const [simulationState, setSimulationState] = useFlag(
		"optimization-simulation-real-state",
		STATE,
	);
	const [uiState, setUiState] = useFlag(
		"optimization-simulation-state",
		z.object({
			open: z.boolean(),
			speed: z.int(),
			fit: z.literal(["quadratic", "precise"]),
		}),
	);
	const leader = useStore(CLIENT_STATE, x => {
		const active = x.active();
		return active != null && isLeader(active);
	});

	useEffect(() => {
		if (!leader || uiState == null || uiState.speed == 0) {
			return;
		}

		const numSteps = Math.pow(8, uiState.speed-1);
		let cur = simulationState == null
			? { ...createState() }
			: { ...simulationState, visited: [...simulationState.visited] };

		let totalSteps = simulationState?.totalSteps ?? 0;
		const stats = new Stats<number>();
		stats.map = new Map(simulationState?.stats);

		for (let i = 0; i < numSteps; i++) {
			cur.steps++;
			totalSteps++;

			if (cur.id == 0 && cur.state) {
				cur.state = false;
				cur.count++;

				if (cur.count >= cur.n) {
					stats.add(cur.n, cur.steps);
					cur = createState();
				}
			} else if (
				cur.id != 0 && !cur.state
				&& !assertNotNull(cur.visited[cur.id], "cur.visited.length == n")
			) {
				cur.state = true;
				cur.visited[cur.id] = true;
			}

			cur.id = Math.floor(Math.random()*cur.n);
		}

		const tm = window.setTimeout(() => {
			setSimulationState({ ...cur, totalSteps, stats: stats.map });
		}, 250);

		return () => {
			clearTimeout(tm);
		};
	}, [leader, setSimulationState, simulationState, uiState]);

	const fitCurve = useCallback(
		async (pts: readonly (readonly [number, SingleStats])[]) => {
			if (uiState?.fit == "quadratic") {
				return await quadFit(50, x => x, pts);
			}
			if (pts.length <= 1) return null;

			const maxCount = assertNotNull(COUNTS.at(-1), "counts nonempty");
			const h = [0];
			let hi = 0;
			for (let i = 1; i < maxCount; i++) {
				hi = h[i] = hi+1/i;
			}

			const points = fillPoints(x => x, 50, pts.map(v => v[0]), x => {
				return x*(assertNotNull(
					h[Math.round(x)-1],
					"h[x-1] should be computed",
				)+x-1);
			});

			return {
				label: (
					<div className="flex flex-col text-xs">
						<h4 className={LABEL_CLASS}>Curve</h4>
						<div className="p-1 py-2">
							<Katex>{"f(n) = n\\left(n-1 + H_{n-1}\\right)"}</Katex>
						</div>
					</div>
				),
				points,
				color: [0, 0, 255] as const,
			} as const;
		},
		[uiState?.fit],
	);

	return (
		<div className={clsx(POINTER_CLASS, "my-4 border border-subtle p-2 pl-3")}>
			<div
				className={clsx(
					POINTER_CLASS,
					"flex flex-row items-center justify-end gap-1",
				)}>
				<Collapse horizontal open={uiState?.open != true}>
					<h4 className={clsx(CARD_TITLE_CLASS)}>Simulation</h4>
				</Collapse>
				<Collapse horizontal open={uiState?.open == true} className="mr-auto">
					<div className="flex gap-2">
						{(["precise", "quadratic"] as const).map(v => (
							<Button key={v} dark={uiState?.fit != v}
								bright={uiState?.fit == v} className="h-9 py-0" onClick={() => {
								if (uiState != null) {
									setUiState({ ...uiState, fit: v });
								}
							}}>
								{v == "quadratic" ? "Quadratic fit" : "Formula"}
							</Button>
						))}
					</div>
				</Collapse>
				{simulationState && (
					<span className={clsx("mr-2 text-mid", SMALL_EMPHASIS_CLASS)}>
						Step {simulationState.totalSteps}
					</span>
				)}
				<ButtonRow
					actions={[{
						icon: PlayIcon,
						size: 28,
						action: uiState == null || uiState.speed == 0 ? "start" : null,
						className: "text-green-400",
						key: "start",
					}, {
						icon: ChevronsLeftIcon,
						action: uiState && uiState.speed > 1 ? "slower" : null,
						className: "text-red-400",
						key: "slower",
						size: 25,
					}, {
						icon: ChevronsRightIcon,
						action: uiState && uiState.speed < MAX_SPEED && uiState.speed != 0
							? "faster"
							: null,
						className: "text-green-400",
						key: "faster",
						size: 25,
					}, {
						icon: uiState && uiState.speed == 0 ? BanIcon : SquareIcon,
						action: uiState?.open != true
							? null
							: uiState.speed != 0
							? "pause"
							: "close",
						className: "text-red-400",
						stroke: true,
						key: "stop",
						size: 25,
					}] as const satisfies ButtonRowAction<Action>[]}
					run={(a: Action) => {
						if (a == "start") {
							if (uiState == null) {
								setUiState({
									open: true,
									speed: DEFAULT_SPEED,
									fit: "precise",
								});
							} else {
								setUiState({ ...uiState, speed: DEFAULT_SPEED, open: true });
							}
						} else if (a == "close") {
							if (uiState != null) {
								setUiState({ ...uiState, open: false, speed: 0 });
								setSimulationState(null);
							}
						} else if (a == "faster") {
							if (uiState != null && uiState.speed < MAX_SPEED) {
								setUiState({ ...uiState, speed: uiState.speed+1 });
							}
						} else if (a == "pause") {
							if (uiState != null) {
								setUiState({ ...uiState, speed: 0 });
							}
							// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
						} else if (a == "slower") {
							if (uiState != null && uiState.speed > 1) {
								setUiState({ ...uiState, speed: uiState.speed-1 });
							}
						} else {
							return a satisfies never;
						}
					}} />
			</div>
			<Collapse open={uiState?.open}>
				<div className={POINTER_CLASS}>
					{simulationState && (
						<EditorStats renderKey={x => `n=${x}`} stats={simulationState.stats}
							oldStats={null} name="Graph" fitCurve={fitCurve} compact />
					)}
					{simulationState && (
						<SimpleSwitchState state={simulationState}
							throttle={uiState != null && uiState.speed != 0}
							runState={null} />
					)}
				</div>
			</Collapse>
			<Collapse open={uiState?.open != true}>
				<p className="pt-6 pb-4 text-center text-mid">
					Click the{" "}
					<PlayIcon className="inline translate-y-[-0.05em] fill-subtle stroke-0" />
					{" "}
					to run the simulation.
				</p>
			</Collapse>
		</div>
	);
}

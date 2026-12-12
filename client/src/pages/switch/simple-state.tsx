import {
	CARD_TITLE_CLASS,
	SMALL_TITLE_CLASS,
	SwapAnimation,
} from "@/client/src/ui";
import x1Image from "@/client/src/x1.png";
import x2Image from "@/client/src/x2.png";
import type { EditorRunState } from "@/shared/api";
import type { SimplePuzzleState } from "@/shared/puzzle-types";
import { assertNotNull, fill } from "@/shared/util";
import clsx from "clsx";
import { ChevronUpIcon } from "lucide-preact";
import { useEffect, useRef, useState } from "preact/hooks";
import sleepingImage from "./sleeping.png";
import switchNeutralImage from "./switch-neutral.png";
import switchImage from "./switch.png";
import thinkingImage from "./thinking.png";
import thinking1Image from "./thinking1.png";
import thinking2Image from "./thinking2.png";

export function SimpleSwitchState({ state: newState, throttle, runState }: {
	state: SimplePuzzleState;
	/** should be disabled if stopped, enabled if actively updating */
	throttle?: boolean;
	runState: EditorRunState | null;
}) {
	const [oldState, setOldState] = useState(newState);
	// throttle so transitions aren't constantly fucked
	const unmatched = oldState != newState;
	const state = !(throttle ?? runState?.stopped == null) ? newState : oldState;

	const latestStateRef = useRef(newState);
	useEffect(() => {
		latestStateRef.current = newState;
	}, [newState]);
	useEffect(() => {
		if (!unmatched) return;
		const tm = window.setInterval(() => {
			setOldState(latestStateRef.current);
		}, 700);
		return () => {
			clearInterval(tm);
		};
	}, [unmatched]);

	const ref = useRef<HTMLDivElement>(null);
	const pointerRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const root = assertNotNull(ref.current, "ref is null");
		const pointer = assertNotNull(pointerRef.current, "ref is null");
		const current: HTMLDivElement | null = root.querySelector(
			`div[data-i="${state.id}"]`,
		);
		if (!current) return;

		const position = () => {
			const cols = getComputedStyle(root).gridTemplateColumns.split(" ").length;
			// yeah.....
			const rowHeight = assertNotNull(
				current.querySelector(".prisoner")?.clientHeight,
				"should have image",
			);
			current.style.transitionDelay = "";
			current.style.paddingBottom = `${pointer.clientHeight}px`;

			pointer.style.translate = `${
				current.offsetLeft+current.offsetWidth/2-pointer.offsetWidth/2
			}px ${(1+Math.floor(state.id/cols))*rowHeight}px`;
			pointer.style.opacity = "1";
		};

		const observer = new ResizeObserver(() => {
			position();
		});
		observer.observe(root);
		position();

		return () => {
			observer.disconnect();
			pointer.style.opacity = "0";
			current.style.paddingBottom = "0";
			current.style.transitionDelay = "400ms";
		};
	}, [state]);

	const stateBool = typeof state.state == "boolean"
		? state.state
		: (state.state == 1 ? null : state.state == 2);
	const stateNum = typeof state.state == "boolean"
		? (state.state ? 1 : 0)
		: state.state;

	return (
		<>
			<h4 className={clsx("mx-auto w-fit py-2", SMALL_TITLE_CLASS)}>
				Current state
			</h4>
			<div ref={ref}
				className="relative grid max-h-80 grid-flow-row grid-cols-2 gap-x-2 overflow-y-auto md:grid-cols-6">
				{fill(
					state.n,
					i => (
						<div key={i}
							className="relative mx-auto animate-fade-in transition-all"
							data-i={i}>
							<SwapAnimation className="prisoner h-17">
								{i == state.id && (
									<img alt="Active prisoner" src={thinking2Image} />
								)}
								{i == state.id && (
									<img alt="Active prisoner" src={thinking1Image} />
								)}
								<img
									alt={i == state.id ? "Active prisoner" : "Inactive prisoner"}
									src={i == state.id ? thinkingImage : sleepingImage} />
							</SwapAnimation>

							{state.visited[i] == true && (
								<SwapAnimation className="absolute top-5 left-2 h-17">
									<img alt="Visited" src={x1Image} />
									<img alt="Visited" src={x2Image} />
								</SwapAnimation>
							)}

							<span
								className={clsx(
									"absolute -top-1 -left-1 z-5 text-white text-shadow-[black_1px_2px,black_-1px_2px]",
									CARD_TITLE_CLASS,
								)}>
								{i}
							</span>
						</div>
					),
				)}
				<div ref={pointerRef}
					className="absolute pb-2 opacity-0 transition-all duration-700">
					<ChevronUpIcon className="-mb-2 translate-x-0.5 animate-pulse text-accent" />
					<div className="flex gap-1">
						<div className="relative">
							<span
								className={clsx(
									"absolute -top-1 left-[15px] z-5 -translate-x-1/2 text-white text-shadow-[black_1px_2px,black_-1px_2px]",
									CARD_TITLE_CLASS,
								)}>
								{stateNum}
							</span>
							<img src={stateBool == null ? switchNeutralImage : switchImage}
								alt={`${
									stateBool == null ? "Neutral" : stateBool ? "On" : "Off"
								} switch`}
								className={clsx(
									"size-7 opacity-70 transition-all duration-700",
									stateBool == true
										&& "-scale-x-100 brightness-125 hue-rotate-90",
								)} />
						</div>
					</div>
				</div>
			</div>
		</>
	);
}

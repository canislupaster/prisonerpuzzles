import { assertNotNull } from "@/shared/util";
import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

// preact useid + prerendering is fucked apparently
let nextId = 0;

export function Pixelate(
	{ children, unpixelate, className }: {
		unpixelate: boolean;
		children?: ComponentChildren;
		className?: string;
	},
) {
	// firefox / safari are bad & dont support the SVG filter. appears as blur in safari, see below for the INSANE firefox hack.
	const [badPixelation, id] = useMemo(
		() =>
			[
				typeof navigator == "undefined"
				|| (/Firefox\/|Safari\//.test(navigator.userAgent)
					&& !navigator.userAgent.includes("Chrome")),
				`pixelate-${nextId++}`,
			] as const,
		[],
	);

	const scaledDownRef = useRef<HTMLDivElement>(null);
	const compositeRef = useRef<SVGFECompositeElement>(null);
	const morphologyRef = useRef<SVGFEMorphologyElement>(null);
	const [done, setDone] = useState(false);
	useEffect(() => {
		const update = (progress: number) => {
			if (badPixelation) {
				const scale = progress == 1 ? 1 : (20-5)*(1-progress)+5;
				assertNotNull(scaledDownRef.current?.style, "ref is null").transform =
					`scale(${1/scale})`;
				assertNotNull(
					scaledDownRef.current?.parentElement?.style,
					"ref is null",
				).transform = `perspective(10000px) scale(${scale}) rotateY(0.01deg)`;
			} else {
				const size = `${10-9*progress}`;
				compositeRef.current?.setAttribute("width", size);
				compositeRef.current?.setAttribute("height", size);
				morphologyRef.current?.setAttribute("radius", `${5*(1-progress)}`);
			}

			if (progress == 1) {
				// eslint-disable-next-line @eslint-react/set-state-in-effect
				setDone(true);
			}
		};

		if (done && unpixelate) {
			return;
		}

		// eslint-disable-next-line @eslint-react/set-state-in-effect
		setDone(false);
		update(0);
		if (!unpixelate) return;

		const started = performance.now();
		const int = window.setInterval(() => {
			update(Math.min((performance.now()-started)/600, 1));
			// 20 fps
		}, 1000/20);

		return () => {
			clearInterval(int);
		};
	}, [done, badPixelation, unpixelate]);

	const noFilter = unpixelate && done;

	// INCREDIBLY HACKY FIREFOX SHIT
	// force rasterization before filter. fetile apparently makes imagerendering work
	// otherwise its mega laggy
	return badPixelation
		? (
			<div className="origin-top-left" style={noFilter
				? undefined
				: {
					imageRendering: "pixelated",
					transform: "perspective(10000px) scale(20) rotateY(0.01deg)",
				}}>
				<svg width="0" height="0">
					<defs>
						<filter id={id} x="0" y="0">
							<feTile />
						</filter>
					</defs>
				</svg>
				<div style={noFilter
					? undefined
					: { filter: `url(#${id})`, transform: "scale(5%)" }}
					ref={scaledDownRef} // gotta keep margins inside
					className={clsx(
						"box-border origin-top-left border-[0.01px] border-transparent",
						className,
					)}>
					{children}
				</div>
			</div>
		)
		: (
			<>
				<svg height="0">
					<defs>
						<filter id={id} x="0" y="0">
							<feFlood x="10" y="10" height="1" width="1" flood-color="white" />
							<feComposite ref={compositeRef} width="10" height="10" />
							<feTile result="a" />
							<feColorMatrix in="SourceGraphic" type="luminanceToAlpha"
								result="mask" />
							<feComposite in2="mask" in="a" operator="in" />
							<feMorphology ref={morphologyRef} operator="dilate" radius="5" />
						</filter>
					</defs>
				</svg>
				<div style={{ filter: noFilter ? undefined : `url(#${id})` }}
					className={className}>
					{children}
				</div>
			</>
		);
}

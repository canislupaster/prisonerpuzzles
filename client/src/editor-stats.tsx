import type { SingleStats } from "@/shared/puzzle-types";
import { assertNotNull, fill } from "@/shared/util";
import clsx from "clsx";
import { ChartColumnIcon } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { polynomial } from "regression";
import { useImmediateAction } from "./action";
import dataTrash from "./data-trash.webp";
import {
	Collapse,
	Katex,
	LABEL_CLASS,
	SMALL_EMPHASIS_CLASS,
	SMALL_TITLE_CLASS,
} from "./ui";

/** so it mounts cleanly, not as some random vnodes */
function QuadraticFitLabel({ fit }: { fit: ReturnType<typeof polynomial> }) {
	return (
		<div className="flex flex-col text-xs">
			<h4 className={LABEL_CLASS}>Quadratic fit</h4>
			<Katex className="mt-1">{`r^2 = ${fit.r2}`}</Katex>
			<Katex>
				{`y = ${
					fit.equation.map((x, i) =>
						i == 0 ? x : i == 1 ? `${x} x` : `${x} x^${i}`
					).join(" + ")
				}`}
			</Katex>
		</div>
	);
}

export function fillPoints<K>(
	mapK: (k: K) => number,
	n: number,
	xs: readonly K[],
	fn: (x: number) => number,
) {
	const first = assertNotNull(xs[0], "pts.length>1"),
		last = assertNotNull(xs.at(-1), "pts.length>1");
	const a = mapK(first), b = mapK(last);
	let i = 0;
	return fill(n, j => {
		const x = b*j/(n-1)+a*(1-j/(n-1));
		while (true) {
			const nxt = mapK(assertNotNull(xs[i+1], "i+1<pts.length"));
			if (nxt < x) {
				i++;
				continue;
			}
			const cur = mapK(assertNotNull(xs[i], "i<pts.length"));
			return [i+(x-cur)/Math.max(1e-6, nxt-cur), fn(x)] as const;
		}
	});
}

export async function quadFit<K>(
	n: number,
	mapK: (k: K) => number,
	pts: readonly (readonly [K, SingleStats])[],
) {
	if (pts.length <= 1) return null;

	const total = pts.reduce((a, b) => a+b[1].count, 0);
	const fit = (await import("regression")).polynomial(
		pts.flatMap(p =>
			fill<[number, number]>(Math.ceil(p[1].count/total*25), [
				mapK(p[0]),
				p[1].sumSteps/Math.max(p[1].count, 1),
			])
		),
		// otherwise we get nans if order + 1 exceeds # points
		{ order: Math.min(2, pts.length-1), precision: 2 },
	);

	return {
		label: <QuadraticFitLabel fit={fit} />,
		points: fillPoints(mapK, n, pts.map(x => x[0]), x => fit.predict(x)[1]),
	};
}

export function EditorStats<K>(
	{ stats, oldStats, renderKey, name, fitCurve, compact = false }: {
		stats: ReadonlyMap<K, SingleStats>;
		oldStats: ReadonlyMap<K, SingleStats> | null;
		renderKey: (x: K) => ComponentChildren;
		name: ComponentChildren;
		compact?: boolean;
		fitCurve?: (
			pts: readonly (readonly [K, SingleStats])[],
		) => Promise<
			Readonly<
				{
					points: readonly (readonly [number, number])[];
					label: ComponentChildren;
					color?: readonly [number, number, number];
				}
			> | null
		>;
	},
) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const containerRef = useRef<HTMLDivElement>(null);

	const x = useMemo(() => {
		const data = [
			...new Set(stats.keys()).union(new Set(oldStats?.keys())).values(),
		].map(k => ({
			k,
			d: [stats, oldStats].map(r => {
				const v = r?.get(k);
				return v && v.count > 0
					? {
						avg: v.sumSteps/v.count,
						dev: Math.sqrt(
							(v.sumSquareSteps-v.sumSteps*v.sumSteps/v.count)/v.count,
						),
						old: r == oldStats,
						v,
					}
					: null;
			}).filter(x => x != null),
		})).sort((a, b) => {
			if (typeof a.k == "number" && typeof b.k == "number") return a.k-b.k;
			return String(a.k).localeCompare(String(b.k));
		});

		const ds = data.flatMap(v => v.d);
		const min = ds.reduce((a, b) => Math.min(a, b.avg-b.dev), 0);
		const max = ds.reduce((a, b) => Math.max(a, b.avg+b.dev), 0)*1.1;
		const nTicks = Math.min(max-min+1, 10);
		const heightPx = Math.min(Math.max(Math.sqrt(max-min+1)*5, 120), 400);
		return {
			data,
			max,
			min,
			nTicks,
			heightPx,
			tickHeight: heightPx/nTicks,
			pxToValue: (px: number) => px/heightPx*(max-min)+min,
			valueToPx: (v: number) => (v-min)/(max-min)*heightPx,
		};
	}, [stats, oldStats]);

	const dataRef = useRef<typeof x>(x);
	useEffect(() => {
		dataRef.current = x;
	}, [x]);

	const { value: fitted } = useImmediateAction(
		async () => {
			if (fitCurve == null) return;
			return await fitCurve(
				x.data.map(({ k, d: s }) => s[0] ? [k, s[0].v] as const : null).filter(
					x => x != null
				),
			);
		},
		[fitCurve, x.data],
		{ throttleMs: 1000 },
	);

	// assumes x spacing is consistent, which is fineee
	const curveStateRef = useRef<{ t: number; cur: { x: number; y: number }[] }>({
		t: 0,
		cur: [],
	});

	useEffect(() => {
		if (fitted == null) return;

		const container = assertNotNull(containerRef.current, "container is null");
		const canvas = assertNotNull(canvasRef.current, "canvas is null");
		const ctx = assertNotNull(canvas.getContext("2d"), "couldn't get ctx");
		const s = curveStateRef.current;
		const color = (fitted.color ?? [255, 0, 0]).join(",");

		const render = () => {
			ctx.resetTransform();
			ctx.clearRect(0, 0, canvas.width, canvas.height);

			ctx.translate(0, dataRef.current.heightPx);
			ctx.scale(
				1,
				-dataRef.current.heightPx/Math.max(
					dataRef.current.max-dataRef.current.min,
					100,
				),
			);

			const offs = [...container.children].map(c =>
				(c as HTMLDivElement).offsetWidth/2+(c as HTMLDivElement)
					.offsetLeft-container.offsetLeft
			);
			const mapX1 = (x: number) => {
				const u = offs[Math.floor(x)], v = offs[Math.ceil(x)] ?? u;
				if (u == null || v == null) return null;
				return v*(x%1)+u*(1-x%1);
			};

			const sx = mapX1(s.t);
			const mapX = (x: number) => {
				const x1 = mapX1(x);
				if (x > s.t && x1 != null) {
					const r = x-s.t;
					if (r > 1 || sx == null) return null;
					const r2 = r*r;
					return [x1*r2+sx*(1-r2), 1-r2] as const;
				}
				return x1 == null ? null : [x1, 1] as const;
			};

			ctx.lineWidth = 5;
			ctx.lineCap = "round";

			for (let i = 0; i < s.cur.length; i += 3) {
				const [a, b, c, d] = s.cur.slice(i, i+4).map(d => {
					const x2 = mapX(d.x);
					return x2 == null ? null : { x: x2[0], t: x2[1], y: d.y };
				});
				if (!a || !b || !c || !d) {
					break;
				}

				if (d.t < 1) {
					const g = ctx.createLinearGradient(a.x, a.y, d.x, d.y);
					g.addColorStop(0, `rgba(${color},${a.t})`);
					g.addColorStop(1, `rgba(${color},${d.t})`);
					ctx.strokeStyle = g;
				} else {
					ctx.strokeStyle = `rgb(${color})`;
				}

				ctx.beginPath();
				ctx.moveTo(a.x, a.y);
				ctx.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y);
				ctx.stroke();
			}
		};

		const obs = new ResizeObserver(() => {
			canvas.width = container.clientWidth;
			canvas.height = container.clientHeight;
			render();
		});
		obs.observe(container);

		const cpy = [...fitted.points];
		while (cpy.length%3 != 1) {
			cpy.push(assertNotNull(cpy.at(-1), "cpy should be nonempty"));
		}

		s.cur = [
			...s.cur.slice(0, cpy.length),
			...cpy.slice(s.cur.length).map(([x, y]) => ({ x, y })),
		];

		const maxX = assertNotNull(s.cur.at(-1)?.x, "graph should not be empty");
		s.t = Math.min(s.t, maxX);

		let frame: number | undefined;
		const st = performance.now();
		let lt = st;
		const cb = (t: number) => {
			const dt = Math.exp(-(t-lt)*1e-3);
			s.t = Math.min(s.t*dt+(maxX+1)*(1-dt), maxX+1);
			let cont = false;
			for (let i = 0; i < s.cur.length; i++) {
				const a = s.cur[i], b = cpy[i];
				if (!a || !b || Math.abs(a.x-b[0])+Math.abs(a.y-b[1]) < .1) continue;
				cont = true;
				a.x = dt*a.x+(1-dt)*b[0];
				a.y = dt*a.y+(1-dt)*b[1];
			}
			lt = t;
			render();
			if (s.t < maxX+1 || cont) {
				frame = requestAnimationFrame(cb);
			}
		};

		cb(st);
		return () => {
			if (frame != null) {
				cancelAnimationFrame(frame);
			}
			obs.disconnect();
		};
	}, [fitted]);

	if (x.data.length == 0) {
		return (
			<div className="flex flex-col items-center gap-1 pt-1">
				<img src={dataTrash} alt="Data being thrown away" className="size-18" />
				<p>Not enough data to plot statistics.</p>
			</div>
		);
	}

	return (
		<Collapse>
			<div className="flex justify-center gap-2 pt-2">
				<ChartColumnIcon className="mt-1 size-5" />
				<p className={clsx(SMALL_TITLE_CLASS, "mb-2")}>{name}</p>
			</div>
			<div className="relative">
				<div className="absolute inset-0 -z-5">
					{fill(
						x.nTicks+1,
						i => (
							<div style={{ top: `${x.tickHeight*i}px` }}
								className="absolute inset-x-0 flex -translate-y-1/2 animate-fade-in items-center gap-1"
								key={i}>
								<span
									className="animate-fade-in font-sans text-xs font-bold text-subtle"
									style={{ animationDelay: "800ms" }}>
									{Math.round(x.pxToValue(x.tickHeight*(x.nTicks-i)))}
								</span>
								<div className="h-px grow bg-subtle/40" />
							</div>
						),
					)}
				</div>

				{/* fit curve */}
				<div
					className={clsx(
						"group absolute top-2 left-12 z-10 w-fit transition-opacity",
						fitted?.label == null
							? "opacity-0"
							: "opacity-50 hover:z-20 hover:opacity-100",
					)}>
					<div className="-z-10 border border-subtle bg-nearblack p-1 px-2">
						{fitted?.label}
					</div>
				</div>
				<canvas
					className={clsx(
						"absolute inset-0 transition-opacity",
						fitted == null ? "opacity-0" : "opacity-100",
					)}
					inert
					ref={canvasRef} />

				<div
					className="flex min-w-xs justify-center pr-7 pl-2 **:transition-all md:pr-5"
					ref={containerRef}>
					{x.data.map(({ k, d }) => {
						return (
							<div className={"group/outer flex grow-[.2] justify-center"}
								key={k}>
								<Collapse horizontal>
									<div className="flex animate-fade-in flex-col items-center gap-1">
										<div style={{ height: `${x.heightPx}px` }}
											className="mx-auto w-1 animate-[scale-x-up_200ms_ease-out] bg-bright/50 group-hover/outer:bg-bright" />
										{d.map(({ avg, dev, old }) => (
											<div key={old}
												style={{
													top: `${x.heightPx-x.valueToPx(avg+dev)}px`,
													height: `${x.valueToPx(2*dev)}px`,
												}}
												className={clsx(
													"group/inner absolute w-5",
													old
														&& "opacity-50 transition-opacity hover:opacity-100",
												)}>
												<div
													className={clsx(
														"absolute inset-y-0 left-1/2 w-2 -translate-x-1/2 animate-[scale-x-up_300ms_ease-out_backwards]",
														old
															? "bg-accent/70"
															: "z-10 bg-white group-hover/inner:w-1 group-hover/inner:bg-accent/50",
													)}>
												</div>
												{[-1, 1].map(d => (
													<div
														className={clsx(
															"absolute left-1/2 z-10 w-5 -translate-x-1/2 animate-[scale-x-up_300ms_ease-out_backwards]",
															old
																? "h-0.5 bg-accent"
																: "h-1 bg-white outline-2 outline-black group-hover/inner:h-0.5 group-hover/inner:outline-transparent group-hover/outer:bg-accent",
															d == -1
																? "top-0 -translate-y-1/2"
																: "bottom-0 translate-y-1/2",
														)}
														key={d}>
													</div>
												))}
												<span
													className={clsx(
														"absolute bottom-1/2 translate-y-1/2 text-xs! whitespace-nowrap group-hover/outer:z-11",
														old
															? "right-full pr-1 text-white"
															: "left-full z-10 ml-0.5 animate-fade-in bg-black/50 px-0.5 text-subtle group-hover/outer:text-white",
														SMALL_EMPHASIS_CLASS,
													)}>
													{Math.round(avg)}
													{!compact && (
														<>
															<span
																className={clsx(
																	"inline-block translate-y-[-0.1rem] text-[0.5rem]",
																	!old && "group-hover/outer:text-mid",
																)}>
																±
															</span>
															{Math.round(dev)}
														</>
													)}
													{old && (
														<span className="block h-0 pt-0.5 text-[0.7em] leading-0 text-accent">
															last run
														</span>
													)}
												</span>
											</div>
										))}
										<div
											className={clsx(
												LABEL_CLASS,
												"animate-fade-in group-hover/outer:text-white",
											)}
											style={{ animationDelay: "800ms" }}>
											{renderKey(k)}
										</div>
									</div>
								</Collapse>
							</div>
						);
					})}
				</div>
			</div>
		</Collapse>
	);
}

import { RNG } from "@/shared/rng";
import { assertNotNull, fill, hsl2rgb } from "@/shared/util";
import clsx from "clsx";
import { useContext, useRef, useState } from "preact/hooks";
import { useImmediateAction } from "./action";
import { DisableAnimationContext } from "./ui";

export function GlitchText(
	{ text, canvasClassName }: { text: string; canvasClassName?: string },
) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const disable = useContext(DisableAnimationContext);
	const [done, setDone] = useState(false);
	const [done2, setDone2] = useState(false);

	useImmediateAction(async abort => {
		if (done2 || disable) {
			return;
		}

		const delayMs = 50;
		const stepFold = 15;
		const resHeight = 20;
		let nSteps = 0;

		const canvas = assertNotNull(canvasRef.current, "canvas not initialized");
		const ctx = assertNotNull(canvas.getContext("2d"), "ctx null");

		await document.fonts.ready;

		const style = getComputedStyle(canvas);
		ctx.font = style.font;
		ctx.textBaseline = "alphabetic";
		const metrics = ctx.measureText(text);
		const realHeight =
			metrics.fontBoundingBoxAscent+metrics.fontBoundingBoxDescent;
		const h = canvas.height = resHeight;
		const w = canvas.width = Math.ceil(
			(metrics.actualBoundingBoxLeft+metrics
				.actualBoundingBoxRight)/realHeight*resHeight,
		);

		ctx.font = style.font;
		ctx.scale(resHeight/realHeight, resHeight/realHeight);
		ctx.fillStyle = "white";
		ctx.fillText(text, 0, metrics.fontBoundingBoxAscent);
		const data = ctx.getImageData(0, 0, w, h);

		canvas.style.imageRendering = "pixelated";
		const newData = ctx.createImageData(w, h);

		canvas.style.width = `${
			metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight
		}px`;
		canvas.style.height = `${realHeight}px`;
		ctx.clearRect(0, 0, w, h);

		const rng = new RNG(Math.floor(Math.random()*1e9));
		const shuffled = rng.shuffle(fill(h, i =>
			rng.shuffle(fill(w, j => {
				const filled =
					assertNotNull(data.data[4*(w*i+j)+3], "out of bounds pixel access")
						> 140;
				return { d: filled ? 1 : 0, cur: { i, j, last: -1000, value: filled } };
			}))));

		const dirs = [false, true].map(x => fill(w, i => x ? w-1-i : i));

		const doneExtraSteps = 800;
		let doneAt: number | null = null;

		const step = () => {
			nSteps++;
			if (doneAt != null) {
				return nSteps-doneAt < doneExtraSteps;
			}

			const swap = (
				x: typeof shuffled[number][number],
				b: typeof shuffled[number][number],
			) => {
				[x.cur, b.cur] = [b.cur, x.cur];
				if (x.cur.value != b.cur.value) x.cur.last = b.cur.last = nSteps;
			};
			let f = false;
			for (let i = 0; i < h; i++) {
				for (const j of rng.pick(dirs)) {
					const x = assertNotNull(shuffled[i]?.[j], "valid index");
					const b = shuffled[i]?.[j+1];
					const c = shuffled[i+1]?.[j];
					const p = Math.random() < .5/(nSteps*.001);
					f ||= x.cur.i != i || x.cur.j != j;
					if (x.cur.i != i && Math.random() < .1) {
						const o = shuffled[x.cur.i]?.filter(y => y.cur.i != i);
						if (o && o.length > 0) {
							swap(rng.pick(o), x);
						}
					} else if (
						b
						&& (!p && x.cur.j > b.cur.j
							|| (p && b.cur.j <= j && (x.cur.j >= j+1 || b.cur.j < x.cur.j)))
					) {
						swap(x, b);
					} else if (
						c
						&& (!p && c.cur.i < x.cur.i
							|| p && c.cur.i <= i && (x.cur.i >= i+1 || c.cur.i < x.cur.i))
					) {
						swap(x, c);
						i++;
					}
				}
			}

			if (!f) {
				doneAt = nSteps;
				setDone(true);
			}
			return true;
		};

		const int = window.setInterval(() => {
			for (let i = 0; i < stepFold; i++) {
				if (!step()) {
					setDone2(true);
					break;
				}
			}

			for (let i = 0; i < h; i++) {
				for (let j = 0; j < w; j++) {
					const x = shuffled[i]?.[j];
					if (x) {
						const a = x.cur.value ? 1 : 0;
						const l = Math.max(1-1/(.05*(nSteps-x.cur.last+1)), 0);
						const l2 = 0.5;
						const u = l*a+(1-l)*(1-a);
						const v = a*l2+x.d*(1-l2);
						x.d = (u+v)*.5;
						const [r, g, b] = hsl2rgb(
							140+100*u,
							(1-v)*(1-v),
							Math.min(1, x.d*1.5),
						);
						newData.data.set([r, g, b, 255], 4*(newData.width*i+j));
					}
				}
			}

			ctx.putImageData(newData, 0, 0);
		}, delayMs);

		abort.onabort = () => {
			clearInterval(int);
		};
	}, [disable, done2, text]);

	return (
		<div className="relative">
			<div
				className={clsx(!done ? "opacity-0" : "opacity-100", "leading-none")}>
				{text}
			</div>
			<canvas inert ref={canvasRef}
				className={clsx(
					"absolute top-0 left-0 animate-fade-in transition-opacity duration-3000",
					done ? "opacity-0" : "opacity-100",
					canvasClassName,
				)} aria-label={text}>
			</canvas>
		</div>
	);
}

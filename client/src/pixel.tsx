import { assertNotNull, easeInOutQuart, fill, loadImage } from "@/shared/util";
import { useContext, useEffect, useRef } from "preact/hooks";
import { useAction } from "./action";
import { DisableAnimationContext } from "./ui";

type V3 = [number, number, number];
const rot = (v: V3, ax: 0 | 1 | 2, rad: number, coeff: number = 1) => {
	const [i, j] = ([[1, 2], [0, 2], [0, 1]] as const)[ax];
	const c = Math.cos(rad)*coeff+1-coeff, s = Math.sin(rad)*coeff;
	const nv = [...v] as V3;
	nv[i] = c*v[i]-s*v[j];
	nv[j] = s*v[i]+c*v[j];
	return nv;
};

export function PixelImageTransition(
	{ src, scale = 2.1, color = false, decay }: {
		src: string;
		scale?: number;
		color?: boolean;
		decay?: number;
	},
) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const disable = useContext(DisableAnimationContext);

	const { start, stop } = useAction(async (abort: AbortSignal) => {
		const canvas = assertNotNull(canvasRef.current, "missing ref");
		const ctx = assertNotNull(canvas.getContext("2d"), "no canvas 2d ctx");
		const fps = 15;

		const img = await loadImage(src);
		if (abort.aborted) return;

		const size = Math.ceil(scale*Math.max(img.width, img.height));
		const dx = (scale*img.width-size)/2, dy = (scale*img.height-size)/2;
		canvas.style.imageRendering = "pixelated";
		ctx.imageSmoothingEnabled = false;
		canvas.width = canvas.height = size;

		ctx.drawImage(img, dx, dy, scale*img.width, scale*img.height);
		const imgData = ctx.getImageData(0, 0, size, size, {
			pixelFormat: "rgba-unorm8",
		});
		const cells = new Map<
			string,
			{ color: string; opacity: number; active: boolean; x: number; y: number }
		>();
		const imgCells = fill(imgData.width*imgData.height, i => {
			const [r, g, b, a] = imgData.data.slice(4*i, 4*i+4);
			if (r == null || g == null || b == null || a == null) return null;
			if (a < 10) return null;
			return {
				color: color ? `rgb(${r},${g},${b})` : `white`,
				opacity: a/255,
				y: (dy+(i-i%size)/size)/(size-1)-.5,
				x: (dx+i%size)/(size-1)-.5,
				d: (Math.random()-.5)*.8,
			};
		}).filter(x => x != null);

		let t = Math.random()*200, rt = 0;
		const int = window.setInterval(() => {
			rt++;
			const coeff = decay == null ? 1 : decay/(decay+rt*rt);
			t += .1*coeff;
			if (coeff < .01) clearInterval(int);

			const f = (a: number, b: number, c: number) => {
				const t2 = t+c;
				const r = t2%b < a ? (t2%b)/a : 0;
				return easeInOutQuart(r);
			};

			for (const [id, cell] of cells.entries()) {
				if (cell.active) {
					cell.active = false;
					cell.color = `hsl(${Math.random()*150+100},${
						90+Math.random()*10
					}%,80%)`;
				} else {
					cell.opacity *= .9;
					if (cell.opacity < .2) {
						cells.delete(id);
						continue;
					}
					for (const [dx, dy] of [[-1, 0], [1, 0]] as const) {
						const old = cells.get(`${cell.x+dx}\n${cell.y+dy}`);
						if (
							(old == null || old.opacity < cell.opacity*.6)
							&& cell.opacity*.6 > .2
						) {
							cells.set(`${cell.x+dx}\n${cell.y+dy}`, {
								color: cell.color,
								opacity: Math.max(.3, (old?.opacity ?? 0)+cell.opacity*.2),
								active: false,
								x: cell.x+dx,
								y: cell.y+dy,
							});
						}
					}
				}
			}

			for (const imgCell of imgCells) {
				const v = rot(
					[imgCell.x, imgCell.y, imgCell.d*Math.sin(f(8, 10, 5)*Math.PI)],
					1,
					t-.4*Math.sin(t),
					coeff,
				);
				const [x, y] = rot(v, 0, 2*Math.PI*f(8, 23, 3), coeff);
				const nx = Math.round((.5+x)*(size-1));
				const ny = Math.round((.5+y)*(size-1));

				const prev = cells.get(`${nx}\n${ny}`);
				const r = Math.max(
					Math.min((prev?.opacity ?? 0)*.9+imgCell.opacity*.3, 1),
					imgCell.opacity,
				);
				cells.set(`${nx}\n${ny}`, {
					color: imgCell.color,
					opacity: r,
					active: r > .9,
					x: nx,
					y: ny,
				});
			}

			ctx.clearRect(0, 0, size, size);
			ctx.save();
			for (const cell of cells.values()) {
				ctx.globalAlpha = cell.opacity;
				ctx.fillStyle = cell.color;
				ctx.fillRect(cell.x, cell.y, 1, 1);
			}
			ctx.restore();
		}, Math.round(1000/fps));

		abort.onabort = () => {
			clearInterval(int);
		};
	});

	useEffect(() => {
		if (disable) return;

		const canvas = assertNotNull(canvasRef.current, "missing ref");
		const observer = new IntersectionObserver(entries => {
			if (entries[0]?.isIntersecting == true) {
				start();
			} else {
				stop();
			}
		});
		observer.observe(canvas);

		return () => {
			observer.disconnect();
			stop();
		};
	}, [start, stop, src, scale, color, decay, disable]);

	return <canvas ref={canvasRef} className="size-full" />;
}

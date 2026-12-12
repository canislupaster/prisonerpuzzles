import {
	assertNotNull,
	fill,
	hsl2rgb,
	loadImage,
	rgb2hsl,
} from "@/shared/util";
import { clsx } from "clsx";
import * as matter from "matter-js";
import { Body } from "matter-js";
import { useEffect, useRef, useState } from "preact/hooks";
import { useImmediateAction } from "./action";
import chevronImage from "./chevron.png";
import cloudsImage from "./clouds.png";
import forbImage from "./forb.png";
import mcModalImage from "./mcmodal.png";
import planeImage from "./plane.png";
import presentImage from "./present.png";
import { ReactShader, ShaderRectProvider } from "./shader";
import {
	Button,
	DISPLAY_TITLE_CLASS,
	Modal,
	RainbowText,
	SwapAnimation,
} from "./ui";
import upSignImage from "./up-sign.png";
import x1Image from "./x1.png";
import x2Image from "./x2.png";

const EXPLODE_IMAGES = import.meta.glob("./present-explode-*.png", {
	eager: true,
	import: "default",
});

const PRESENT_SIZE_PX = 128;
const MIN_W = 500;
const MIN_H = 500;
const GOAL_HEIGHT = 5_000;

export function Presents(
	{ name, end }: { name: string | null; end: () => void },
) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const divRef = useRef<HTMLDivElement>(null);

	const [done, setDone] = useState(false);
	useEffect(() => {
		if (done) {
			window.localStorage.setItem("present-done", "1");
		}
	}, [done]);

	useImmediateAction(async abort => {
		const canvas = assertNotNull(canvasRef.current, "canvas null");
		const div = assertNotNull(divRef.current, "div null");
		const ctx = assertNotNull(canvas.getContext("2d"), "no ctx");
		const sim = matter.Engine.create({ gravity: { y: 1 } });

		const walls = matter.Composite.create({ label: "walls" });
		const presents = matter.Composite.create({ label: "presents" });
		const setWalls = () => {
			canvas.width = Math.max(MIN_W, canvas.clientWidth);
			canvas.height = Math.max(MIN_H, canvas.clientHeight);

			const bottom = matter.Bodies.rectangle(
				canvas.width/2,
				50,
				canvas.width,
				100,
				{ isStatic: true },
			);
			const left = matter.Bodies.rectangle(-50, 0, 100, 2*GOAL_HEIGHT, {
				isStatic: true,
			});
			const right = matter.Bodies.rectangle(
				canvas.width+50,
				0,
				100,
				2*GOAL_HEIGHT,
				{ isStatic: true },
			);
			walls.bodies.forEach(x => {
				x.collisionFilter.category =
					x.collisionFilter.group =
						1;
			});
			matter.Composite.clear(walls, false);
			matter.Composite.add(walls, [bottom, left, right]);
		};

		setWalls();
		const rsz = new ResizeObserver(setWalls);
		rsz.observe(canvas);

		const offscreen = new OffscreenCanvas(PRESENT_SIZE_PX, PRESENT_SIZE_PX);
		const c2 = assertNotNull(offscreen.getContext("2d"), "ctx null");

		c2.imageSmoothingEnabled = false;
		const image = await loadImage(presentImage);
		const forb = await loadImage(forbImage);
		const chevron = await loadImage(chevronImage);
		const explode = await Promise.all(
			[presentImage, ...Object.values(EXPLODE_IMAGES) as string[]].map(
				loadImage,
			),
		);

		if (abort.aborted) return;

		const rehueMap = new WeakMap<HTMLImageElement, Map<number, ImageData>>();
		const rehue = (el: HTMLImageElement, x: number) => {
			const m = rehueMap.getOrInsert(el, new Map());
			return m.getOrInsertComputed(x, () => {
				c2.drawImage(el, 0, 0, PRESENT_SIZE_PX, PRESENT_SIZE_PX);
				const data = c2.getImageData(0, 0, PRESENT_SIZE_PX, PRESENT_SIZE_PX);

				const newData = new ImageData(PRESENT_SIZE_PX, PRESENT_SIZE_PX);
				for (let i = 0; i < data.data.length; i += 4) {
					const [r, g, b, a] = data.data.slice(i, i+4);
					if (r == null || g == null || b == null || a == null) continue;
					const [h, s, l] = rgb2hsl(r/255, g/255, b/255);
					newData.data.set([...hsl2rgb(h+x, s, l), a], i);
				}
				return newData;
			});
		};

		const isFord = new Set<number>();
		const level = new Map<number, number>();
		let groups: [matter.Body, matter.Body, number, number][] = [];

		const levelSize = (lvl: number) => PRESENT_SIZE_PX*Math.sqrt(lvl*.1+1);
		const spawn = (group: number, lvl: number, replace: matter.Body | null) => {
			const size = levelSize(lvl);
			const presentBody = matter.Bodies.rectangle(0, 0, size, size, {
				restitution: .8,
				collisionFilter: { category: 1, mask: 1, group },
				mass: .1,
				inertia: 300,
			});

			if (replace == null) {
				Body.setPosition(presentBody, {
					x: canvas.width/2,
					y: -canvas.height/2,
				});
			} else {
				Body.setPosition(presentBody, replace.position);
				Body.setVelocity(presentBody, replace.velocity);
				Body.setAngle(presentBody, replace.angle);
				Body.setAngularVelocity(presentBody, replace.angularVelocity);
			}

			level.set(presentBody.id, lvl);
			if (Math.random() < .07 && replace != null) isFord.add(presentBody.id);
			matter.Composite.add(presents, presentBody);
			return presentBody;
		};

		let group = -1;
		const spawn2 = (replace: matter.Body) => {
			const lvl = assertNotNull(level.get(replace.id), "no level for body")+1;
			const a = spawn(group, lvl, replace);
			const b = spawn(group, lvl, replace);
			group--;
			groups.push([a, b, Math.random()*2-1, sim.timing.timestamp]);
		};

		matter.Events.on(sim, "beforeUpdate", () => {
			groups = groups.filter(([a, b, perpMul, start]) => {
				const hit = matter.Collision.collides(a, b);
				if (!hit || hit.depth < .3) {
					a.collisionFilter.group = b.collisionFilter.group = 0;
					return false;
				}

				const { bodyA, bodyB, normal, depth } = hit;
				const stiffness = 1e-5;
				const normalWithDir = matter.Vector.add(
					normal,
					matter.Vector.mult(matter.Vector.perp(normal), perpMul),
				);
				const timeMul = 1+(sim.timing.timestamp-start)*2e-3;
				const aForce = matter.Vector.mult(
					normalWithDir,
					Math.min(
						depth*stiffness,
						.7/matter.Vector.magnitude(normalWithDir),
					)*timeMul*timeMul,
				);
				const bForce = matter.Vector.neg(aForce);

				Body.applyForce(bodyA, bodyA.position, aForce);
				Body.applyForce(bodyB, bodyB.position, bForce);

				return true;
			});
		});

		let currentHeight = 0;
		let done = false;
		let hasSpawned = false;
		let historicPresents: [matter.Body, number][] = [];
		const click = (ev: PointerEvent) => {
			const intersect =
				matter.Query.point(presents.bodies, {
					x: ev.offsetX,
					y: ev.offsetY-canvas.height-currentHeight,
				})[0];
			if (!intersect || intersect.collisionFilter.group != 0) return;

			spawn2(intersect);
			matter.Composite.remove(presents, intersect);
			historicPresents.push([intersect, sim.timing.timestamp]);
			hasSpawned = true;
		};

		canvas.addEventListener("pointerdown", click);
		spawn(0, 0, null);

		matter.Composite.add(sim.world, [walls, presents]);

		let pt = performance.now();
		const streamers = new Map<number, number[]>();
		const cb = () =>
			requestAnimationFrame(t => {
				const dt = Math.min(1000/30, t-pt);
				matter.Engine.update(sim, dt);
				const d = Math.exp(-dt*1e-3*(1+5*currentHeight/GOAL_HEIGHT));
				pt = t;

				const maxHeight = -presents.bodies.reduce(
					(a, b) => Math.min(a, b.position.y),
					0,
				);
				if (maxHeight > GOAL_HEIGHT) {
					setDone(true);
					done = true;
				}

				const target = Math.max(0, maxHeight-canvas.height*.7);
				currentHeight = target*(1-d)+d*currentHeight;

				div.style.bottom = `${Math.round(-currentHeight)}px`;

				ctx.resetTransform();
				ctx.clearRect(0, 0, canvas.width, canvas.height);

				ctx.translate(0, canvas.height+currentHeight);

				const drawPresent = (present: matter.Body, img: HTMLImageElement) => {
					ctx.save();
					ctx.translate(present.position.x, present.position.y);
					ctx.rotate(present.angle);

					const lvl = assertNotNull(level.get(present.id), "no level");
					let data: HTMLImageElement | OffscreenCanvas = img;
					if (data != forb) {
						c2.clearRect(0, 0, offscreen.width, offscreen.height);
						c2.putImageData(rehue(img, lvl*27), 0, 0);
						data = offscreen;
					}
					const size = levelSize(lvl);
					ctx.drawImage(data, -size/2, -size/2, size, size);

					ctx.restore();
				};

				for (const present of presents.bodies) {
					drawPresent(present, isFord.has(present.id) ? forb : image);

					if (!hasSpawned) {
						const yOff = (1+Math.sin(t*3e-3))*15;

						ctx.drawImage(
							chevron,
							present.position.x-chevron.width/2,
							present.bounds.min.y-yOff-30,
						);
					}
				}

				historicPresents = historicPresents.filter(([present, start]) => {
					const frameTime = 100,
						d = sim.timing.timestamp-start,
						f = (d%frameTime)/frameTime;
					const frame = Math.floor(d/frameTime);
					const from = explode[frame], end = explode[frame+1];
					if (!from) return false;
					ctx.globalAlpha = 1-f;
					drawPresent(present, from);
					if (end) {
						ctx.globalAlpha = f;
						drawPresent(present, end);
					}
					ctx.globalAlpha = 1;
					return true;
				});

				if (done) {
					ctx.resetTransform();

					for (let x = 5; x < canvas.width; x += 10) {
						const inc = Math.max(canvas.height*.3, 500);
						const a = streamers.getOrInsert(x, [-Math.random()*inc]);
						while (true) {
							const p = a.at(-1);
							if (p != null && p > canvas.height) break;
							a.push(Math.random()*inc+50+(p ?? 0));
						}
						while (a[0] != null && a[1] != null && a[0] < 0 && a[1] < 0) {
							a.shift();
						}

						const d = (1+.5*Math.sin(x*7+t*1e-3))*dt*6e-2;
						for (let i = 0; i < a.length; i++) {
							const u = assertNotNull(a[i], "in range"), v = a[i+1];
							a[i] = u-d;
							if (v == null) continue;
							const grad = ctx.createLinearGradient(0, u, 0, v);
							grad.addColorStop(0, "#ffea4dff");
							grad.addColorStop(1, "#ffea4d00");
							ctx.fillStyle = grad;
							ctx.fillRect(x, u, 5, v-u);
						}
					}
				}

				frame = cb();
			});

		let frame = cb();

		document.body.style.overflow = "hidden";
		abort.onabort = () => {
			document.body.style.overflow = "";
			canvas.removeEventListener("pointerdown", click);
			cancelAnimationFrame(frame);
			rsz.disconnect();
		};
	}, []);
	const [confirmClose, setConfirmClose] = useState(false);

	return (
		<>
			<Modal open={confirmClose} title="Back to puzzle" onClose={() => {
				setConfirmClose(false);
			}}>
				<p>sure you don't want to play my little game?</p>
				<div className="mt-4 flex gap-2">
					<Button autofocus bright onClick={() => {
						end();
					}}>
						Return to puzzle
					</Button>
					<Button onClick={() => {
						setConfirmClose(false);
					}}>
						Close
					</Button>
				</div>
			</Modal>
			<button
				className="fixed top-5 right-5 z-52 opacity-75 hover:opacity-100 md:top-10 md:right-10 [&_img]:size-10 md:[&_img]:size-15"
				aria-label="Close"
				onClick={() => {
					setConfirmClose(true);
				}}>
				<SwapAnimation>
					<img alt="Close" src={x1Image} />
					<img alt="Close" src={x2Image} />
				</SwapAnimation>
			</button>
			<canvas
				className="fixed bottom-0 left-1/2 z-50 size-full min-h-[500px] min-w-[500px] -translate-x-1/2 animate-fade-in"
				ref={canvasRef} />
			{done && (
				<ShaderRectProvider>
					<div className="fixed top-1/2 left-1/2 z-51 flex min-w-[80dvw] -translate-1/2 animate-[fade-in_2s] flex-col items-center justify-center p-4 text-center">
						{name != null
							? (
								<>
									<h2 className={clsx(DISPLAY_TITLE_CLASS, "opacity-90")}>
										yay holidays,
									</h2>
									<h1 className={clsx(DISPLAY_TITLE_CLASS, "text-8xl!")}>
										<RainbowText>{name}</RainbowText>
									</h1>
									<p>from your favorite wolf</p>
								</>
							)
							: (
								<h1 className={clsx(DISPLAY_TITLE_CLASS, "text-8xl!")}>
									<RainbowText>yay holiday!</RainbowText>
								</h1>
							)}
						<Button autofocus onClick={end} className="mt-8">
							Back to puzzle
						</Button>
						<div inert
							className="absolute -inset-20 -z-10 bg-radial-[closest-side] from-black to-transparent" />
						<div inert
							className="absolute -inset-60 -z-10 bg-radial-[closest-side] from-black to-transparent" />
						<ReactShader fullscreen={false} className="absolute inset-0 -z-5" />
					</div>
				</ShaderRectProvider>
			)}
			<div inert className="fixed z-49 size-full animate-fade-in">
				<div ref={divRef}
					className="absolute inset-x-0 bottom-0 h-[9000px] bg-linear-to-t from-transparent via-sky-400 to-blue-600">
					<img src={upSignImage} alt="Go up"
						className="absolute bottom-[10px] left-[20%] size-40" />
					<img src={mcModalImage} alt="McModal"
						className="absolute right-[20%] bottom-[1500px] w-80 sm:w-130" />
					<div
						style={{
							backgroundImage: `url(${planeImage})`,
							imageRendering: "pixelated",
						}}
						className="absolute inset-x-0 bottom-[2000px] h-40 animate-[background-x_5s_infinite_linear] bg-contain bg-no-repeat" />
					{fill(
						3,
						i => (
							<div
								style={{
									backgroundImage: `url(${cloudsImage})`,
									imageRendering: "pixelated",
									bottom: `${3300+i*200}px`,
								}}
								className={clsx(
									"absolute inset-x-0 h-[100px] bg-size-[400px]",
									i%2 == 0
										? "animate-[background-x-slow_10s_infinite_linear]"
										: "animate-[background-x-slow_12s_infinite_linear_reverse]",
								)}
								key={i} />
						),
					)}
					<div className="absolute inset-x-0 bottom-[5000px] h-7 animate-pulse bg-linear-to-t to-red-500" />
					<div className="absolute inset-x-0 bottom-0 h-[10px] bg-green-400" />
				</div>
			</div>
		</>
	);
}

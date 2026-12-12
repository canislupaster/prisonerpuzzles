import { assertNotNull } from "@/shared/util";
import { clsx } from "clsx";
import { type ComponentChildren, createContext } from "preact";
import {
	type MutableRef,
	useContext,
	useEffect,
	useRef,
	useState,
} from "preact/hooks";
import type { JSX } from "preact/jsx-runtime";
import { useImmediateAction } from "./action";
import fragmentProcessShaderSource from "./postprocess.frag?raw";
import fragmentShaderSource from "./shader.frag?raw";
import { DisableAnimationContext } from "./ui";
import {
	FBO,
	type FBOChannel,
	Graphics,
	Program,
	Rectangle,
	Shader,
	Texture,
} from "./webgl";

export const SCROLL_Y_MARGIN_PX = 100;
export const SCROLL_Y_MARGIN = `${SCROLL_Y_MARGIN_PX}px`;

type ShaderRect = {
	element: HTMLElement;
	hoveredTime: number | null;
	pointerMove: ((x: number, y: number) => void) | null;
	expandHover: boolean;
	darken: number;
	brighten: number;
	time: boolean;
	intro: boolean;
};
const ShaderRectContext = createContext<
	{
		elements: MutableRef<Set<ShaderRect>>;
		onChange: MutableRef<(() => void) | null>;
	}
>({ elements: { current: new Set() }, onChange: { current: null } });

export function ShaderRectProvider(
	{ children }: { children?: ComponentChildren },
) {
	const rectsRef = useRef(new Set<ShaderRect>());
	const onChangeRef = useRef<() => void>(null);
	return (
		<ShaderRectContext.Provider
			value={{ elements: rectsRef, onChange: onChangeRef }}>
			{children}
		</ShaderRectContext.Provider>
	);
}

export function ShaderRect(
	{
		hover = true,
		expandHover = false,
		time = false,
		brighten = 0,
		darken = 0,
		intro = false,
		recreate = false,
		onPointerOver,
		hovered,
		onPointerOut,
		onPointerCancel,
		onPointerMove,
		children,
		className,
		...props
	}: {
		hover?: boolean;
		hovered?: boolean;
		expandHover?: boolean;
		time?: boolean;
		darken?: number;
		brighten?: number;
		intro?: boolean;
		recreate?: boolean;
		className?: string;
	} & Omit<JSX.IntrinsicElements["div"], "class">,
) {
	const ctx = useContext(ShaderRectContext);
	const disable = useContext(DisableAnimationContext);
	const divRef = useRef<HTMLDivElement>(null);
	const rectRef = useRef<ShaderRect>(null);
	useEffect(() => {
		if (disable) return;
		const elements = ctx.elements.current;
		const div = assertNotNull(divRef.current, "missing div ref");
		let rect: ShaderRect = {
			intro,
			darken,
			element: div,
			hoveredTime: null,
			pointerMove: null,
			expandHover,
			brighten,
			time,
		};
		rectRef.current = rect;
		const observer = new IntersectionObserver(ev => {
			if (ev[0]?.isIntersecting == true) {
				elements.add(rect);
			} else {
				elements.delete(rect);
				if (recreate) {
					rectRef.current = rect = { ...rect };
				}
			}
			ctx.onChange.current?.();
		}, { scrollMargin: SCROLL_Y_MARGIN });
		observer.observe(div);
		return () => {
			rectRef.current = null;
			elements.delete(rect);
			observer.disconnect();
		};
	}, [
		brighten,
		darken,
		expandHover,
		intro,
		recreate,
		time,
		ctx.elements,
		ctx.onChange,
		disable,
	]);
	useEffect(() => {
		if (hovered != null && rectRef.current) {
			rectRef.current.hoveredTime = hovered ? performance.now() : null;
		}
	}, [hovered]);
	return (
		<div ref={divRef} aria-hidden={children != null ? "false" : "true"}
			tabIndex={children != null ? undefined : -1} // allow interaction on mobile at great expense
			className={clsx("touch-[pan-y,pinch-zoom]", className)} {...props}
			onPointerOver={ev => {
				if (hover && rectRef.current != null) {
					rectRef.current.hoveredTime = performance.now();
				}
				onPointerOver?.(ev);
			}} onPointerOut={ev => {
			if (rectRef.current != null) rectRef.current.hoveredTime = null;
			onPointerOut?.(ev);
		}} onPointerCancel={ev => {
			if (rectRef.current != null) rectRef.current.hoveredTime = null;
			onPointerCancel?.(ev);
		}} onPointerMove={ev => {
			rectRef.current?.pointerMove?.(ev.clientX, ev.clientY);
			onPointerMove?.(ev);
		}}>
			{children}
		</div>
	);
}

type Properties = Record<
	"angle" | "dx" | "dy" | "x" | "y" | "act2" | "act" | "time" | "expandSize"
		| "contrast",
	number
>;

class ActiveTracker extends DisposableStack {
	oldX: number | null = null;
	oldY: number | null = null;

	constructor(public readonly rect: ShaderRect, private props: Properties) {
		super();
		rect.pointerMove = (clientX, clientY) => {
			const r = rect.element.getBoundingClientRect();
			const x = clientX-r.left-r.width/2;
			const y = clientY-r.top-r.height/2;
			props.dx += x-(this.oldX ?? x);
			props.dy += y-(this.oldY ?? y);
			this.oldX = x;
			this.oldY = y;
		};
		this.defer(() => {
			rect.pointerMove = null;
		});
	}
}

class Tracker extends DisposableStack {
	private byRect = new WeakMap<ShaderRect, Properties>();
	private active: ActiveTracker | null = null;

	constructor() {
		super();
		this.defer(() => {
			this.active?.dispose();
		});
	}

	get(rect: ShaderRect, dt: number) {
		const props = this.byRect.getOrInsertComputed(
			rect,
			() => ({
				angle: 0,
				contrast: 0,
				x: Math.random()*1000,
				y: Math.random()*1000,
				act2: rect.intro ? 1 : 0,
				act: 0,
				dx: 0,
				dy: 0,
				time: rect.time || rect.intro ? 0 : 50,
				expandSize: 0,
			}),
		);

		const d = Math.exp(-2*dt);
		const d2 = Math.exp(-.5*dt);

		if (this.active?.rect != rect && rect.hoveredTime != null) {
			this.active?.dispose();
			this.active = new ActiveTracker(rect, props);
		}

		const active = this.active?.rect == rect ? 1 : 0;
		props.act2 = d2*props.act2+(1-d2)*active;
		if (this.active?.rect == rect) {
			const { oldX, oldY } = this.active;
			const mag = Math.hypot(oldX ?? 0, oldY ?? 0);
			const step = Math.exp(-10*Math.max(0, .5-mag/rect.element.clientWidth));
			props.angle += mag > 1
				? step*(1-d)*(-props.dx*(oldY ?? 0)+props.dy*(oldX ?? 0))/mag*.02
				: 0;

			if (rect.hoveredTime == null) {
				this.active.dispose();
				this.active = null;
			}
		}

		props.x += .01*props.dx;
		props.y += .01*props.dy;
		props.dx *= d;
		props.dy *= d;
		props.time += (rect.time ? 1 : props.act2)*dt;
		if (rect.expandHover) {
			props.contrast =
				((1+rect.darken)*active-rect.darken)*.1+props.contrast*.9;
			props.expandSize = 20*Math.max(0, props.contrast)*.5;
		}

		props.act = Math.sqrt(props.act2*props.act2+rect.brighten*rect.brighten);
		return props;
	}
}

export function ReactShader(
	{ fullscreen = true, keepAlive = false, className, ...attrs }:
		& JSX.IntrinsicElements["div"]
		& { fullscreen?: boolean; keepAlive?: boolean },
) {
	const divRef = useRef<HTMLDivElement>(null);
	const { elements, onChange: onAdd } = useContext(ShaderRectContext);

	const [hasElements, setHasElements] = useState(
		keepAlive || elements.current.size > 0,
	);
	useEffect(() => {
		onAdd.current = () => {
			setHasElements(keepAlive || elements.current.size > 0);
		};
	}, [elements, keepAlive, onAdd]);

	const disable = useContext(DisableAnimationContext);

	useImmediateAction(async abort => {
		const el = assertNotNull(divRef.current, "missing div");
		if (disable || !hasElements) {
			el.style.opacity = "0";
			return;
		}

		el.style.opacity = "1";

		using stack = new DisposableStack();
		const canvas = document.createElement("canvas");
		const gl = canvas.getContext("webgl2", { alpha: true, antialias: false });
		if (gl == null || !gl.getExtension("EXT_color_buffer_float")) return;
		stack.defer(() => {
			canvas.remove();
		});

		const tracker = stack.use(new Tracker());
		const graphics = stack.use(
			new Graphics({
				mount: el,
				canvas,
				alpha: true,
				autosize: true,
				multisample: false,
			}),
		);
		graphics.scale = 1;

		const program = stack.use(
			new Program(
				graphics,
				stack.use(new Shader(graphics, "fragment", fragmentShaderSource)),
				graphics.passthroughVertexShader,
				{
					iTime: "float",
					iResolution: "vec2",
					iMouse: "vec2",
					activation: "float",
					contrast: "float",
					angle: "float",
					transform: "mat3",
				},
			),
		);
		const processProgram = stack.use(
			new Program(
				graphics,
				stack.use(
					new Shader(graphics, "fragment", fragmentProcessShaderSource),
				),
				graphics.passthroughVertexShader,
				{
					c: "float",
					full: "texture",
					prev: "texture",
					half_res: "texture",
					iResolution: "vec2",
					transform: "mat3",
				},
			),
		);

		const fboTex = stack.use(
			new Texture(graphics, {
				type: "rgba8",
				wrap: "clamp",
				interpolation: "nearest",
			}),
		);
		const fboColorChannel: FBOChannel = { type: "color", tex: fboTex };
		const fbo = stack.use(
			new FBO(graphics, { scale: 1, channels: [fboColorChannel] }),
		);
		const downsampledTex = stack.use(
			new Texture(graphics, {
				type: "rgba8",
				wrap: "clamp",
				interpolation: "linear",
			}),
		);

		const texCopy = stack.use(
			new Texture(graphics, {
				type: "rgba8",
				wrap: "clamp",
				interpolation: "linear",
			}),
		);
		const resize = () => {
			texCopy.loadBuffer(null, graphics.width, graphics.height);
		};
		resize();
		graphics.onResize.add(resize);

		const downsampledColorChannel: FBOChannel = {
			type: "color",
			tex: downsampledTex,
		};
		const downsampled = stack.use(
			new FBO(graphics, { scale: .5, channels: [downsampledColorChannel] }),
		);
		const programRect = stack.use(new Rectangle(graphics, program));
		const processRect = stack.use(new Rectangle(graphics, processProgram));

		let lt = graphics.t;
		let c = 0, rt = 0;
		const scrollCb = () => {
			rt = graphics.t+1;
		};
		window.addEventListener("scroll", scrollCb);
		stack.defer(() => {
			window.removeEventListener("scroll", scrollCb);
		});

		console.log("starting shader for ", el);
		while (!abort.aborted) {
			const dt = graphics.t-lt;

			{
				graphics.setTarget(fbo);
				graphics.clear([fboColorChannel, [0, 0, 0, 0]]);

				let yo: number, xo: number = 0;
				if (fullscreen) {
					el.style.top = `${window.scrollY-SCROLL_Y_MARGIN_PX}px`;
					el.style.left = `${window.scrollX}px`;
					yo = SCROLL_Y_MARGIN_PX;
				} else {
					const { left, top } = el.getBoundingClientRect();
					yo = -top;
					xo = -left;
				}

				const scale = graphics.scale*fbo.scaleFactor;
				for (const rect of elements.current) {
					const { width, height, left, top } = rect.element
						.getBoundingClientRect();
					const offset = [left+xo-1, top+yo-1] as const;
					const size = [width+2, height+2] as const;

					const props = tracker.get(rect, dt);
					const o = props.expandSize;
					const x = scale*(offset[0])-o/2;
					const y = scale*(offset[1])-o/2;
					const w = scale*size[0]+o;
					const h = scale*size[1]+o;
					programRect.render({
						transform: [[w/fbo.width, 0, 0], [0, h/fbo.height, 0], [
							(2*x+w)/fbo.width-1,
							1-(2*y+h)/fbo.height,
							0,
						]],
						iTime: props.time,
						contrast: props.contrast,
						activation: props.act,
						iResolution: [size[0], size[1]],
						iMouse: [props.x, props.y],
						angle: props.angle,
					});
				}
			}

			{
				graphics.setTarget(downsampled);
				graphics.copy([[
					{ from: "fbo", fbo, channel: fboColorChannel },
					downsampledColorChannel,
				]], { interpolation: "linear" });
			}

			{
				graphics.setTarget(null);
				const d = Math.exp(-2*dt);
				c = (1-d)*(graphics.t > rt ? .84 : 0)+d*c;
				processRect.render({
					c,
					full: fboTex,
					prev: texCopy,
					half_res: downsampledTex,
					iResolution: [fbo.width, fbo.height],
					transform: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
				});
				graphics.copyToTexture(texCopy, null);
			}

			graphics.setTarget(null);

			lt = graphics.t;
			await graphics.render();
		}

		console.log("stopping shader for ", el);
	}, [disable, elements, fullscreen, hasElements]);

	return (
		<div ref={divRef} inert
			className={clsx("opacity-0 transition-opacity duration-1000", className)}
			{...attrs} />
	);
}

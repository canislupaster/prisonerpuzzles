import { CREATOR_LINK, LEGAL_NAME } from "@/shared/constants";
import { assertNotNull, DATETIME } from "@/shared/util";
import clsx from "clsx";
import {
	ArrowLeft,
	CheckIcon,
	ChevronRightIcon,
	ChevronUpIcon,
	createLucideIcon,
	type LucideIcon,
	X,
	XIcon,
} from "lucide-preact";
import {
	type ComponentChild,
	type ComponentChildren,
	createContext,
	type JSX,
} from "preact";
import { lazy, useLocation } from "preact-iso";
import {
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import { Popover, type PopoverProps } from "react-tiny-popover";
import z from "zod";
import { useStore } from "zustand";
import { trackEvent } from "./analytics";
import { CLIENT_STATE, useRoomUpdater } from "./api";
import { POINTER_CLASS } from "./constants";
import { EditorContext } from "./editor-provider";
import exclamationImage from "./exclamation.png";
import { useFlag, useFlagDefault } from "./flags";
import giveUp1Image from "./give-up-1.png";
import giveUp2Image from "./give-up-2.png";
import heartImage from "./heart.png";
import hrPatternImage from "./hr-pattern.png";
import infohazardImage from "./infohazard.png";
import keyImage from "./key.png";
import { PixelImageTransition } from "./pixel";
import { Pixelate } from "./pixelate";
import questionImage from "./question.png";
import {
	ReactShader,
	SCROLL_Y_MARGIN,
	ShaderRect,
	ShaderRectProvider,
} from "./shader";

export const ExpandedStepForwardIcon = createLucideIcon("ExpandedStepForward", [
	["path", {
		d: "M10.029 4.285A2 2 0 0 0 7 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z",
	}],
	["rect", { x: 2, y: 3, width: 2, height: 18, rx: 1 }],
]);

export const NEW_TAB = { target: "_blank", rel: "noreferrer" } as const;

export const UNDERLINED_LINK =
	"-m-px box-decoration-clone bg-[linear-gradient(var(--link-background),var(--link-background))] bg-position-[0%_calc(100%-1px)] bg-no-repeat bg-[length:100%_1px] p-px [--link-background:var(--color-accent)] duration-200 ease-[cubic-bezier(.22,1,.36,1)] hover:bg-[length:100%_100%] hover:[--link-background:var(--color-darkaccent)] focus-visible:bg-[length:100%_100%] focus-visible:[--link-background:var(--color-darkaccent)] motion-reduce:transition-none";
export const LEAD_TEXT_CLASS = "text-xl text-muted";
export const BULLETED_LIST_CLASS = "list-disc pl-6";
export const CARD_TITLE_CLASS =
	"font-display uppercase text-2xl tracking-[-.04em]";
export const LABEL_CLASS = "font-display uppercase text-sm font-bold uppercase";
export const DISPLAY_TITLE_CLASS =
	"font-display uppercase text-5xl leading-[.95] lg:font-medium tracking-[-.055em] sm:text-6xl lg:text-7xl";
export const SMALL_SECTION_TITLE_CLASS =
	"font-display uppercase md:text-4xl text-3xl tracking-[-.04em]";
const SECTION_TITLE_CLASS =
	"font-display uppercase md:text-5xl text-4xl tracking-[-.04em]";
export const SMALL_EMPHASIS_CLASS = "font-sans text-sm font-semibold";
export const SMALL_TITLE_CLASS =
	"font-display uppercase text-xl tracking-[-.04em]";

function ButtonCorners() {
	const [x, y] = useMemo(
		() => [Math.random() > .5, Math.random() > .5] as const,
		[],
	);
	return (
		<div
			className={clsx(
				"absolute -inset-0.5 -z-1 opacity-0 transition-opacity duration-500 *:transition-transform *:duration-500 [:hover:not(:disabled)>&]:opacity-100",
				x && "-scale-x-100",
				y && "-scale-y-100",
			)}
			inert>
			<div className="absolute top-0 right-0 size-3 translate-x-2 -translate-y-2 border-t border-r border-pink [:hover>*>&]:translate-0" />
			<div className="absolute bottom-0 left-0 size-3 -translate-x-2 translate-y-2 border-b border-l border-accent [:hover>*>&]:translate-0" />
		</div>
	);
}

type ButtonProps = {
	children?: ComponentChildren;
	className?: string;
	icon?: LucideIcon;
	iconRight?: boolean;
	iconClassName?: string;
	wide?: boolean;
	bright?: boolean;
	dark?: boolean;
}
	& (
		| ({ href: string } & Pick<
			JSX.IntrinsicElements["a"],
			"aria-label" | "onClick" | "rel" | "target"
		>)
		| ({ href?: undefined } & Pick<
			JSX.IntrinsicElements["button"],
			"aria-label" | "disabled" | "onClick" | "type" | "autofocus"
		>)
	);

export function Button(
	{
		children,
		className,
		icon: Icon,
		iconClassName,
		bright = false,
		dark = false,
		iconRight = false,
		wide = false,
		...props
	}: ButtonProps,
) {
	const content = (
		<>
			{Icon != null && !iconRight && <Icon class={iconClassName} size={17} />}
			{children}
			<ShaderRect className="absolute inset-0 size-full" expandHover
				darken={dark ? .8 : .5} brighten={bright ? 1 : undefined} />
			<div className="absolute -inset-2 -z-5 bg-linear-to-b from-transparent to-black/50 transition-colors group-hover:opacity-0" />
			{Icon != null && iconRight && <Icon class={iconClassName} size={17} />}
			<ButtonCorners />
		</>
	);
	const buttonClass = clsx(
		"group relative border border-mid bg-transparent p-2 px-4 text-left leading-none transition-all hover:border-transparent hover:text-shadow-xs active:border-accent disabled:cursor-not-allowed disabled:opacity-50",
		Icon != null && "inline-flex items-center gap-1.5",
		Icon != null && (iconRight ? "pr-3" : "pl-3"),
		!wide && "max-w-sm",
		children == null && "pr-3",
		className,
	);
	if (props.href != null) {
		const { href, onClick, rel, target } = props;
		return (
			<a class={buttonClass} href={href} onClick={onClick} rel={rel}
				target={target}>
				{content}
			</a>
		);
	}
	const { disabled, onClick, type = "button" } = props;
	return (
		<button class={buttonClass} disabled={disabled} onClick={onClick}
			type={type}>
			{content}
		</button>
	);
}

export function Input(
	{ className, fillHeight = false, ...props }: JSX.IntrinsicElements["input"]
		& { fillHeight?: boolean },
) {
	const [focused, setFocused] = useState(false);
	return (
		<div className={clsx("relative w-full min-w-0", fillHeight && "h-full")}>
			<input {...props}
				class={clsx(
					"peer text-ink placeholder:text-muted-soft user-invalid:bg-error-bg/40 disabled:text-muted relative z-10 size-full border border-mid px-3 text-base font-light -outline-offset-6 transition-colors duration-200 ease-out outline-none user-invalid:border-error/70 focus:border-transparent focus:outline-2 focus:outline-accent focus:outline-solid disabled:cursor-not-allowed disabled:border-mid/50 disabled:bg-mid/10 motion-reduce:transition-none",
					!fillHeight && "min-h-10",
					className,
				)} onBlur={ev => {
				setFocused(false);
				props.onBlur?.(ev);
			}} onFocus={ev => {
				setFocused(true);
				props.onFocus?.(ev);
			}} />
			<div className="absolute inset-1 bg-black" />
			<ShaderRect recreate
				className="absolute inset-0 hidden transition-all duration-1000 peer-focus:block"
				hovered={focused} />
		</div>
	);
}

export const Katex = lazy(() => import("./katex"));

export const DisableAnimationContext = createContext(false);

/** defaults to show based on prev problem, hints override */
export function Spoiler(
	{
		show,
		showAnyways,
		children,
		type = "normal",
		revealAfter,
		inCollapse = true,
		prevProblem,
		className,
	}: {
		prevProblem?: string;
		show?: boolean;
		showAnyways?: () => void;
		children?: ComponentChildren;
		inCollapse?: boolean;
		className?: string;
	}
		& ({ type?: "normal"; revealAfter?: undefined } | {
			type: "hint";
			revealAfter?: Date;
		}),
) {
	const editorContext = useContext(EditorContext);
	const prevProblemName = prevProblem != null
		? editorContext?.editor?.names.get(prevProblem)
		: null;
	const prevProblemSolved = useStore(
		CLIENT_STATE,
		x =>
			prevProblem != null
			&& x.active()?.state.editors.get(prevProblem)?.doneAt != null,
	);
	show ??= prevProblemSolved;
	const untilReveal = useTimeUntil(revealAfter ?? null);
	const inner = (
		<div
			className={clsx(
				"relative flex flex-col",
				!show && "max-h-120 overflow-hidden",
				className,
			)}>
			{!show && (type == "hint" || showAnyways != null) && (
				<div className="absolute z-20 flex size-full flex-col text-center">
					<div className="flex-[0.5]" />
					<div
						className={clsx(
							"flex max-w-md flex-col items-center justify-center gap-2 self-center px-2 pb-2 drop-shadow-sm",
							type == "hint" ? "min-h-60" : "min-h-80",
						)}>
						<h4 className={CARD_TITLE_CLASS}>INFORMATION HAZARD</h4>
						<div
							className={clsx(type == "hint" ? "size-15" : "size-25", "-my-1")}>
							<PixelImageTransition color src={infohazardImage} scale={1.5}
								decay={100} />
						</div>
						{type == "hint"
							? (
								<>
									<p>
										Need a hint?{" "}
										{!prevProblemSolved && prevProblemName != null
												&& prevProblem != null
											? (
												<>
													I’ll give you one, but I really think{" "}
													<b>
														you should solve{" "}
														<a className={UNDERLINED_LINK}
															href={`#${prevProblem}`}>
															{prevProblemName}
														</a>{" "}
														first
													</b>.
												</>
											)
											: untilReveal != null && (untilReveal > 0
												? `I would wait ${
													Math.ceil(untilReveal/60)
												} more minute${untilReveal <= 60 ? "" : "s"}.`
												: "It’s about time.")}
									</p>
									<Button className="mt-2" onClick={() => showAnyways?.()}>
										Show hint
									</Button>
								</>
							)
							: (
								<>
									{!prevProblemSolved && prevProblemName != null
											&& prevProblem != null
										? (
											<p>
												I’m not your boss, but I really think you should solve
												{" "}
												<a className={UNDERLINED_LINK} href={`#${prevProblem}`}>
													{prevProblemName}
												</a>{" "}
												first.
											</p>
										)
										: (
											<p>
												This content is <b>spoilered for your safety!</b>{" "}
												But if you think you can take it:
											</p>
										)}
									<Button className="mt-2" onClick={() => {
										showAnyways?.();
									}}>
										I don’t care
									</Button>
								</>
							)}
					</div>
				</div>
			)}
			<div
				className={clsx(
					!show
						&& "pointer-events-none -z-20 overflow-hidden opacity-50 select-none",
					!show && (type == "hint" ? "min-h-60" : "min-h-80"),
					"[&>p]:mt-2",
				)}>
				<div inert
					className={clsx(
						"absolute bottom-0 z-10 size-full bg-linear-to-b from-transparent to-black transition-opacity",
						!show ? "opacity-100" : "opacity-0",
					)} />
				<Pixelate unpixelate={show} className="[&>p]:mt-2">
					{!show
						? (
							<DisableAnimationContext.Provider value={true}>
								{children}
							</DisableAnimationContext.Provider>
						)
						: children}
				</Pixelate>
			</div>
		</div>
	);
	return inCollapse ? <Collapse startsOpen>{inner}</Collapse> : inner;
}

export function NoteMarker({ children }: { children?: ComponentChildren }) {
	return (
		<span className="inline pb-1">
			<span
				className={clsx(
					"mr-2 inline-flex translate-y-0.5 items-center gap-1.5 border-1 border-accent bg-accent/20 px-2 py-0.5 pr-1",
					LABEL_CLASS,
				)}>
				<img alt="Important" className="size-4" src={exclamationImage} />
				{children}
			</span>
		</span>
	);
}

export function Hints(
	{ children, hintId, revealScheduleMinutes, className, prevProblem }: {
		children: ComponentChild[];
		hintId: string;
		revealScheduleMinutes: number[];
		prevProblem?: string;
		className?: string;
	},
) {
	const updater = useRoomUpdater();
	const [hintI, setHintI] = useFlagDefault(hintId, z.int(), -1);
	const [currentHint, setCurrentHint] = useFlagDefault(
		`${hintId}-current`,
		z.int(),
		0,
	);
	const created = useStore(CLIENT_STATE, x => x.active()?.state.createdAt);
	const lastDoneAt = useStore(
		CLIENT_STATE,
		x =>
			x.active()?.state.editors.values().map(v => v.doneAt?.getTime()).filter(
				x => x != null
			).reduce(Math.max, 0),
	);
	const [lastReveal, setLastReveal] = useFlagDefault(
		"last-reveal",
		DATETIME,
		created,
	);
	const lastRevealOrSolve = lastDoneAt != null && lastReveal != null
		? new Date(Math.max(lastDoneAt, lastReveal.getTime()))
		: lastReveal;
	return (
		<Card className={clsx("group p-0!", className)}>
			<ShaderRect darken={.5}
				className={clsx("relative z-5 flex", SMALL_TITLE_CLASS)}>
				<img src={keyImage} alt="Key"
					className="ml-2 shrink-0 scale-y-90 -rotate-5 transition-transform group-hover:-translate-y-0.5 group-hover:-rotate-20" />
				<h4 className="m-2">Hints</h4>
				{/* fake border to cover up bottom of shader rect... */}
				<div inert className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-subtle" />
				<div className="flex overflow-x-scroll">
					{children.map((_, i) => (
						// eslint-disable-next-line @eslint-react/no-array-index-key
						<button key={i} disabled={i > hintI+1} onClick={() => {
							setCurrentHint(i);
							if (i == children.length-1) {
								updater.start({
									type: "setFlag",
									flag: `${hintId}-done`,
									value: true,
								});
							}
						}}
							className={clsx(
								"border border-transparent px-2 not-disabled:active:border-accent disabled:opacity-50",
								i == currentHint
									? "bg-white/90 text-black"
									: "not-disabled:hover:bg-accent/20",
							)}>
							{`#${i+1}`}
						</button>
					))}
				</div>
				<div className="absolute inset-0 -z-5 bg-linear-to-r from-black to-transparent" />
			</ShaderRect>
			<Collapse>
				<div className="flex overflow-hidden">
					{children.map((child, i) => (
						// eslint-disable-next-line @eslint-react/no-array-index-key
						<div key={i}
							className="w-full shrink-0 transition-[height,transform]"
							style={{
								translate: `${-currentHint*100}% 0`,
								height: i == currentHint ? "auto" : "0",
							}}>
							<Spoiler prevProblem={prevProblem} inCollapse={false}
								revealAfter={lastRevealOrSolve != null
										&& revealScheduleMinutes[i] != null
									? new Date(
										revealScheduleMinutes[i]*60*1000+lastRevealOrSolve
											.getTime(),
									)
									: undefined} show={hintI >= i} type="hint"
								showAnyways={() => {
									trackEvent("select_content", {
										content_type: "hint",
										content_id: `${hintId}-${i}`,
									});
									setHintI(i);
									setLastReveal(new Date());
								}}>
								<div className="px-4 py-3">{child}</div>
							</Spoiler>
						</div>
					))}
				</div>
			</Collapse>
		</Card>
	);
}

export function Tooltip(
	{ children, tooltip, openDelay = 0, thick = false, ...props }: {
		children: ComponentChildren;
		tooltip: ComponentChildren;
		thick?: boolean;
		openDelay?: number;
	} & JSX.IntrinsicElements["a"] & Omit<PopoverProps, "content" | "isOpen">,
) {
	const [open, setOpen] = useState(0);
	const [reallyOpen, setReallyOpen] = useState(false);
	useEffect(() => {
		const tm = window.setTimeout(() => {
			setReallyOpen(open != 0);
		}, open != 0 ? openDelay : 300);
		return () => {
			clearTimeout(tm);
		};
	}, [open, openDelay]);
	return (
		<Popover isOpen={reallyOpen} padding={8}
			containerClassName={clsx(
				"z-20 transition-opacity delay-100",
				(open == 0 || !reallyOpen) && "opacity-0",
			)} content={
			<ShaderRectProvider>
				<ReactShader fullscreen={false} className="absolute -inset-2" />
				<Collapse className="relative z-10" onMouseEnter={() => {
					setOpen(x => x|2);
				}} onMouseLeave={() => {
					setOpen(x => x&1);
				}}>
					<ShaderRect hover intro brighten={1}
						className={clsx(
							"relative max-w-xs px-5 text-base/relaxed text-offwhite",
							thick ? "py-4" : "py-2",
						)}>
						{tooltip}
						<div
							className={clsx(
								"absolute -z-2 bg-black",
								thick ? "inset-2" : "inset-1",
							)} />
					</ShaderRect>
				</Collapse>
			</ShaderRectProvider>
		} {...props}>
			<a aria-label="Open tooltip" onMouseEnter={() => {
				setOpen(x => x|1);
			}} onMouseLeave={() => {
				setOpen(x => x&2);
			}} onFocus={() => {
				setOpen(x => x|1);
			}} onBlur={() => {
				setOpen(x => x&2);
			}} {...props}>
				{children}
			</a>
		</Popover>
	);
}

export function ReferenceLink(
	{ children, description, href, title }: {
		children: ComponentChildren;
		description: string;
		href: string;
		title: string;
	},
) {
	return (
		<Tooltip thick tooltip={
			<>
				<h4 className={SMALL_TITLE_CLASS}>{title}</h4>
				<p>{description}</p>
			</>
		} href={href} target="_blank">
			<span class={UNDERLINED_LINK}>{children}</span>
		</Tooltip>
	);
}

export function BackButton(
	{ href, children }: { href: string; children: ComponentChildren },
) {
	return (
		<Button className="mb-4" href={href} icon={ArrowLeft}
			iconClassName="transition-transform group-hover:-translate-x-1">
			{children}
		</Button>
	);
}

export function Container(
	{ children, width, padTop = true }: {
		children: ComponentChildren;
		width: "narrow" | "wide";
		padTop?: boolean;
	},
) {
	return (
		<section class="flex grow flex-col items-center px-4 py-5 sm:px-8 lg:py-10">
			{padTop && <div class="flex-[0.3]" />}
			<div
				class={clsx(
					"mx-auto w-full",
					width == "narrow" ? "max-w-3xl" : "max-w-6xl",
				)}>
				{children}
			</div>
		</section>
	);
}

export function Card(
	{ children, className }: { children: ComponentChildren; className?: string },
) {
	return (
		<div className={clsx("border border-subtle p-3 px-4", className)}>
			{children}
		</div>
	);
}

export function ErrorAlert(
	{ title, children, error, className, reset, padTop = true }: {
		title?: string;
		className?: string;
		reset?: () => void;
		padTop?: boolean;
	}
		& ({ error: string | null; children?: never } | {
			children: ComponentChildren;
			error?: never;
		}),
) {
	return (
		<Collapse open={Boolean(children) || error != null} role="alert"
			className={className}>
			{padTop && <div className="pt-1.5" />}
			<div class="relative mt-0 border border-error px-4 py-2 pb-3">
				<div className="flex items-center gap-2">
					<h3 className={CARD_TITLE_CLASS}>Error</h3>
					{title != null && (
						<>
							<div className="my-2 w-0.5 shrink-0 self-stretch bg-subtle" />
							<h4 className={LEAD_TEXT_CLASS}>{title}</h4>
						</>
					)}
				</div>
				<p>{error}</p>
				{children}
				{reset && (
					<Button onClick={reset} icon={XIcon} className="mt-2 text-sm">
						Dismiss
					</Button>
				)}
				<div className="absolute inset-0 -z-10 bg-[#160607]" />
			</div>
			<div className="pb-1.5" />
		</Collapse>
	);
}

export function LoadingAnimation(
	{ className, scale }: { className?: string; scale?: number },
) {
	return (
		<div className={className}>
			<PixelImageTransition scale={scale} src={questionImage} />
		</div>
	);
}

export function LoadingPage() {
	return (
		<main class="flex min-h-[50dvh] w-full flex-col items-center justify-center p-4">
			<LoadingAnimation />
		</main>
	);
}

type CollapseProps = Omit<JSX.IntrinsicElements["div"], "ref"> & {
	open?: boolean;
	horizontal?: boolean;
	startsOpen?: boolean;
};

/** note you should always use padding instead of margin inside for stable
 * positioning. */
export function Collapse(
	{
		children,
		className,
		open = true,
		horizontal = false,
		startsOpen = false,
		...props
	}: CollapseProps,
): ComponentChild {
	const key = horizontal ? "width" as const : "height" as const;
	const outerRef = useRef<HTMLDivElement>(null);
	const innerRef = useRef<HTMLDivElement>(null);
	const mountedRef = useRef(false);

	useLayoutEffect(() => {
		const outer = outerRef.current;
		const inner = innerRef.current;
		if (!outer || !inner) return;

		let active = true;
		outer.style.contentVisibility = "";
		const resize = () => {
			const init = !mountedRef.current && !startsOpen
				? 0
				: outer.getBoundingClientRect()[key];

			mountedRef.current = true;

			const contentRect = inner.getBoundingClientRect();
			const target = open ? contentRect[key] : 0;

			outer.style.transition = "none";
			outer.style[key] = `${init}px`;
			outer.getBoundingClientRect();
			outer.style.transition = "";
			outer.style[key] = `${target}px`;

			if (!open) {
				void Promise.allSettled(outer.getAnimations().map(v => v.finished))
					.then(() => {
						if (active && outer.clientHeight < 1) {
							outer.style.contentVisibility = "hidden";
						}
					});
			}
		};

		const observer = new ResizeObserver(() => {
			resize();
		});
		const loadCb = () => {
			resize();
		};
		if (document.readyState != "loading") resize();
		else document.addEventListener("DOMContentLoaded", loadCb);
		observer.observe(inner);
		return () => {
			active = false;
			document.removeEventListener("DOMContentLoaded", loadCb);
			observer.disconnect();
		};
	}, [key, open, startsOpen]);

	const outerClassName = clsx(
		`
			shrink-0 align-middle transition-[width,height] duration-200 ease-[cubic-bezier(.22,1,.36,1)]
			motion-reduce:transition-none
		`,
		horizontal ? "inline-flex" : "block w-full",
		!startsOpen && (horizontal ? "w-0" : "h-0"),
		className,
	);
	const disableAnimation = useContext(DisableAnimationContext);
	return (
		<div {...props} ref={outerRef} aria-hidden={!open} aria-expanded={open}
			inert={open ? undefined : true} className={outerClassName}
			style={{ overflow: horizontal ? "clip visible" : "visible clip" }}>
			<div ref={innerRef}
				className={horizontal
					? "inline-flex min-w-max"
					: "h-fit w-full min-w-0"}>
				<DisableAnimationContext.Provider value={!open || disableAnimation}>
					{children}
				</DisableAnimationContext.Provider>
			</div>
		</div>
	);
}

const YEAR = new Date().getFullYear();

function Footer() {
	return (
		<footer class="bg-ink text-paper [--contrast:var(--color-paper)]">
			<div class="border-t border-subtle p-5 text-center font-sans text-xs opacity-50 transition-opacity duration-500 hover:opacity-100">
				© {YEAR}{" "}
				<a href={CREATOR_LINK} {...NEW_TAB} className={UNDERLINED_LINK}>
					{LEGAL_NAME}
				</a>. All rights reserved.
			</div>
		</footer>
	);
}

export function SiteFrame({ children }: { children: ComponentChildren }) {
	const path = useLocation().path;
	return (
		<>
			<div class="relative flex min-h-screen flex-col font-body text-offwhite text-shadow-black">
				{children}
				<div className="absolute inset-0 -z-10 overflow-clip">
					<ReactShader keepAlive
						style={{
							top: `-${SCROLL_Y_MARGIN}`,
							height: `calc(100lvh + 2*${SCROLL_Y_MARGIN})`,
						}}
						className="absolute left-0 w-dvw animate-fade-in [animation-delay:300ms]"
						key={path} />
				</div>
			</div>
			<Footer />
		</>
	);
}

export function Heading({ children, id }: { children: string; id: string }) {
	const [copied, setCopied] = useState(false);
	return (
		// yeah this is tangled up with container cls. whoops
		<ShaderRect className="-mx-4 max-w-dvw px-4 sm:-mx-8 sm:px-8" brighten={.8}
			intro>
			<h2 class={`${SECTION_TITLE_CLASS} group relative flex items-baseline`}
				id={id}>
				<div className="absolute -inset-x-9 -inset-y-1 -z-5 max-w-dvw bg-linear-to-l from-transparent to-black" />
				<span className="z-5">{children}</span>
				<a aria-label={`Copy link to ${children}`}
					class="ml-1 inline-block -skew-x-5 px-2 opacity-30 transition-all group-hover:translate-x-2 group-hover:opacity-40 hover:-skew-x-12 hover:opacity-80 focus-visible:translate-x-2 focus-visible:opacity-80"
					href={`#${id}`} onClick={() => {
					void navigator.clipboard.writeText(
						new URL(`#${id}`, window.location.href).href,
					);
					setCopied(true);
					setTimeout(() => {
						setCopied(false);
					}, 1000);
				}}>
					{copied
						? <CheckIcon className="aspect-square h-full stroke-4" />
						: "#"}
				</a>
			</h2>
		</ShaderRect>
	);
}

export function Modal(
	{ open, onClose, closeButton = true, title, children, className, ...props }: {
		open: boolean;
		onClose?: () => void;
		closeButton?: boolean;
		title?: ComponentChildren;
		children?: ComponentChildren;
		className?: string;
	} & JSX.IntrinsicElements["dialog"],
) {
	const modalRef = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const dialog = modalRef.current;
		if (dialog == null) return;
		if (open && !dialog.open) dialog.showModal();
		if (!open && dialog.open) dialog.close();
	}, [open]);
	return (
		<dialog ref={modalRef} key={open}
			className={clsx(
				"group fixed inset-x-0 top-0 z-50 container mx-auto mt-10 flex max-h-[calc(min(50rem,70dvh))] animate-fade-in flex-col items-stretch gap-2 overflow-auto rounded-none border border-subtle bg-black text-inherit delay-0 outline-none [animation-delay:0ms]! not-open:hidden backdrop:bg-black/30 md:mt-[15dvh] md:max-w-2xl",
				className,
			)} onCancel={ev => {
			ev.preventDefault();
			onClose?.();
		}} {...props}>
			<ShaderRectProvider>
				{title != undefined && (
					<>
						<div className="flex items-center justify-between p-3 pb-1 pl-4">
							<h2 className={SMALL_TITLE_CLASS}>{title}</h2>
							{closeButton && (
								<Button icon={X} aria-label="Close" className="w-fit shrink"
									onClick={onClose} />
							)}
						</div>
						<div className="my-0">
							<hr
								className={clsx(
									"absolute inset-x-0 my-auto border-t border-subtle",
								)} />
						</div>
					</>
				)}

				<div className="p-3 pt-2">{children}</div>
				<div className="fixed inset-0 -z-10"
					onPointerDown={() => onClose?.()} />
				{open && (
					<ReactShader className="absolute inset-0 -z-5" fullscreen={false} />
				)}
			</ShaderRectProvider>
		</dialog>
	);
}

function useTimeUntil(until: Date | null) {
	const [time, setTime] = useState<null | number>(null);
	useEffect(() => {
		if (until == null) {
			return;
		}

		let curTimeout: number | null = null;
		const untilNext = () => {
			const nxt = 1001-(Date.now()%1000); // should be strictly in the next second... 1ms delay
			// eslint-disable-next-line @eslint-react/set-state-in-effect
			setTime(Math.floor((until.getTime()-Date.now())/1000));
			curTimeout = window.setTimeout(untilNext, nxt);
		};

		untilNext();
		return () => {
			if (curTimeout != null) clearTimeout(curTimeout);
		};
	}, [until]);
	return until == null ? null : time;
}

export function useLastValue<T>(value: NonNullable<T> | null): T | null {
	const [x, setX] = useState(value);
	useLayoutEffect(() => {
		// eslint-disable-next-line @eslint-react/set-state-in-effect
		if (value != null) setX(value);
	}, [value]);
	return x;
}

export function useChangedValue<T>(original: T, commit: (x: T) => void) {
	const [value, setValue] = useState<T>(original);
	const [committedValue, setCommittedValue] = useState<
		Readonly<{ value: T }> | null
	>(null);
	const [active, setActive] = useState<boolean | "resetting">(false);
	const commitRef = useRef(commit);
	useEffect(() => {
		commitRef.current = commit;
	});

	useEffect(() => {
		if (active == false) {
			// :/
			// eslint-disable-next-line @eslint-react/set-state-in-effect
			setValue(original);
		}
	}, [active, original]);

	useEffect(() => {
		let cb: (() => void) | undefined;
		if (committedValue != null) {
			cb = () => {
				commitRef.current(committedValue.value);
				setCommittedValue(null);
			};
		}
		if (active == "resetting") {
			cb?.();
			cb = () => {
				setActive(false);
			};
		}
		if (cb == null) return;
		const tm = window.setTimeout(cb);
		return () => {
			clearTimeout(tm);
		};
	}, [active, committedValue]);

	return {
		value,
		set: (
			newValue: T,
			{ commit: doCommit = true }: { commit?: boolean } = {},
		) => {
			setValue(newValue);
			setActive(true);
			if (doCommit) {
				setCommittedValue({ value: newValue });
			}
		},
		reset: () => {
			setActive("resetting");
		},
	} as const;
}

const SwapAnimationContext = createContext<Set<readonly HTMLElement[]> | null>(
	null,
);

export function SwapAnimation(
	{ children, ...props }: { children: ComponentChildren }
		& JSX.IntrinsicElements["div"],
) {
	const ctx = assertNotNull(
		useContext(SwapAnimationContext),
		"not used in swapanimationprovider",
	);
	const ref = useRef<HTMLDivElement>(null);
	const filteredChildren = (!Array.isArray(children) ? [children] : children)
		.filter(x => x != null && x != false);
	useLayoutEffect(() => {
		const els = [
			...assertNotNull(ref.current, "ref is null").children,
		] as HTMLElement[];
		els.slice(1).forEach(x => {
			x.hidden = true;
		});
		if (els[0]) {
			els[0].hidden = false;
		}
		if (els.length <= 1) return;
		ctx.add(els);
		return () => ctx.delete(els);
	}, [ctx, filteredChildren.length]);

	return <div ref={ref} {...props}>{filteredChildren}</div>;
}

export function SwapAnimationProvider(
	{ children }: { children: ComponentChildren },
) {
	const valueRef = useRef(new Set<readonly HTMLElement[]>());
	useEffect(() => {
		const state = new Map<readonly HTMLElement[], number>();
		const int = window.setInterval(() => {
			for (const v of valueRef.current) {
				const i = state.get(v) ?? 0;
				const i2 = (i+1)%v.length;
				if (v[i] && v[i2]) {
					v[i].hidden = true;
					v[i2].hidden = false;
				}
				state.set(v, i2);
			}
		}, 800);
		return () => {
			clearInterval(int);
		};
	}, []);
	return (
		<SwapAnimationContext.Provider value={valueRef.current}>
			{children}
		</SwapAnimationContext.Provider>
	);
}

export function SpoilButton(
	{ hintId, editorId, children, className }: {
		hintId?: string;
		editorId: string;
		children?: ComponentChildren;
		className?: string;
	},
) {
	const [allHintsShown] = useFlagDefault(
		hintId != null ? `${hintId}-done` : null,
		z.boolean(),
		false,
	);
	const [confirmShowSolution, setConfirmShowSolution] = useState(false);
	const solved = useStore(
		CLIENT_STATE,
		x => x.active()?.state.editors.get(editorId)?.solved,
	);
	const showSolution = useStore(
		CLIENT_STATE,
		x => x.active()?.state.editors.get(editorId)?.showSolution ?? false,
	);
	const updater = useRoomUpdater();
	return (
		<div className={clsx(className)}>
			<Modal open={confirmShowSolution} title="Show solution?" closeButton
				onClose={() => {
					setConfirmShowSolution(false);
				}}>
				<form onSubmit={ev => {
					ev.preventDefault();
					updater.start({
						type: "setShowSolution",
						editorId,
						showSolution: true,
					});
					setConfirmShowSolution(false);
				}}>
					<p>
						Are you sure?{" "}
						{!allHintsShown && <b>You haven’t even seen all the hints!</b>}
					</p>
					<div className="mt-4 flex gap-2">
						<Button type="submit" bright>Spoil it</Button>
						<Button onClick={() => {
							setConfirmShowSolution(false);
						}}>
							Cancel
						</Button>
					</div>
				</form>
			</Modal>

			<Collapse open={!showSolution}>
				<div
					className={clsx(
						"group flex items-center justify-end gap-2 opacity-50 transition-opacity hover:opacity-100",
						POINTER_CLASS,
					)}>
					{solved == "unsolved"
						? (
							<>
								<div className="size-9">
									<img className="group-hover:hidden" alt="Give up?"
										src={giveUp1Image} />
									<img className="hidden group-hover:block" aria-hidden alt=""
										src={giveUp2Image} />
								</div>
								<h4 className="mr-2 italic">Too hard?</h4>
								<Button className="py-1" iconRight icon={ChevronRightIcon}
									iconClassName="stroke-3 group-hover:translate-x-1 transition-transform"
									onClick={() => {
										setConfirmShowSolution(true);
									}}>
									Spoil solution
								</Button>
							</>
						)
						: (
							<>
								<Button className="py-1" iconRight icon={ChevronRightIcon}
									iconClassName="stroke-3 group-hover:translate-x-1 transition-transform"
									onClick={() => {
										updater.start({
											type: "setShowSolution",
											editorId,
											showSolution: true,
										});
									}}>
									View my solution
								</Button>
							</>
						)}
				</div>
			</Collapse>
			<Collapse open={showSolution}>
				<div className={clsx(POINTER_CLASS, "[&>p]:mt-2")}>{children}</div>
				<button
					className={clsx(
						"group relative mt-4 flex w-full justify-center text-subtle transition-colors hover:text-mid",
					)}
					onClick={() => {
						updater.start({
							type: "setShowSolution",
							editorId,
							showSolution: false,
						});
					}}>
					<div className="absolute -z-2 w-full" aria-hidden>
						<DashedSep />
					</div>
					<div className="relative -z-1 flex items-center gap-1 bg-black px-2 shadow-[0_0_20px_20px_black]">
						<ChevronUpIcon className="transition-transform group-hover:-translate-y-1" />
						Hide solution
					</div>
				</button>
			</Collapse>
		</div>
	);
}

export function DashedSep() {
	return (
		<span className="inline-block h-5 w-full bg-center bg-repeat-x opacity-50"
			style={{ backgroundImage: `url(${hrPatternImage})` }}>
		</span>
	);
}

export function FlagSpoiler(
	{ show, flag, children, ...opt }: Omit<
		Parameters<typeof Spoiler>[0],
		"showAnyways"
	> & { flag: string; revealAfter?: undefined },
) {
	const [showFlag, setShowFlag] = useFlag(flag, z.boolean());
	return (
		<Spoiler show={show ?? (showFlag ?? undefined)} showAnyways={() => {
			trackEvent("select_content", {
				content_type: "spoiler",
				content_id: flag,
			});
			setShowFlag(true);
		}} {...opt}>
			{children}
		</Spoiler>
	);
}

export type ButtonRowAction<T> = Readonly<
	{
		icon: LucideIcon;
		tip?: string;
		action: T | null;
		className: string;
		key: unknown;
		size: number;
		stroke?: boolean;
	}
>;

export function ButtonRow<T>(
	{ actions, run }: {
		actions: readonly ButtonRowAction<T>[];
		run: (x: T) => void;
	},
) {
	return actions.map(
		({ size, icon: Icon, stroke = false, action, key, className, tip }) => {
			const inner = (
				<button aria-label={tip} disabled={action == null} key={key}
					onClick={() => {
						if (action != null) {
							run(action);
						}
					}}
					className="group active:outline-highlight relative size-9 border-2 border-subtle bg-mid/10 p-0 active:border-accent enabled:hover:border-transparent disabled:cursor-not-allowed disabled:opacity-70">
					<ButtonCorners />
					<Icon size={size}
						className={clsx(
							className,
							!stroke
								&& "fill-[currentColor] stroke-transparent group-enabled:group-hover:scale-90 group-enabled:group-hover:stroke-[currentColor]",
							stroke && "group-disabled:stroke-mid",
							"m-auto stroke-[currentColor] stroke-2 transition-all group-hover:fill-transparent group-disabled:fill-mid",
						)} />
				</button>
			);
			return (tip != null
				? (
					<Tooltip className="size-9" key={key} openDelay={500} tooltip={tip}>
						{inner}
					</Tooltip>
				)
				: inner);
		},
	);
}

export function HeartThomas() {
	return (
		<>
			<img src={heartImage} className="mr-2 inline size-4" alt="Heart" />
			<a class={UNDERLINED_LINK} href="https://thomasqm.com">Thomas</a>
		</>
	);
}

export function RainbowText({ children }: { children: string }) {
	return (
		<>
			<span className="sr-only">{children}</span>
			<span
				className="contents *:animate-[rainbow_2s_infinite_ease-in-out] *:leading-1"
				aria-hidden>
				{/* eslint-disable-next-line @typescript-eslint/no-misused-spread */}
				{[...children].map((x, i) => (
					// eslint-disable-next-line @eslint-react/no-array-index-key
					<span key={i}
						style={{
							animationDelay: `-${i/children.length*7000}ms`,
							color: `hsl(${i/children.length*360}, 100%, 90%)`,
							display: x.trim() ? "inline-block" : "inline",
						}}>
						{x}
					</span>
				))}
			</span>
		</>
	);
}

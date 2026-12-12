import { assertNotNull } from "@/shared/util";
import clsx from "clsx";
import { ChevronRightIcon } from "lucide-preact";
import { type ComponentChildren, createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { POINTER_CLASS } from "./constants";
import { LEAD_TEXT_CLASS, SMALL_SECTION_TITLE_CLASS } from "./ui";

export const ExpandedEditorContext = createContext<
	{
		cb: (x: HTMLDivElement, add: boolean) => void;
		elements: Set<HTMLDivElement>;
	}
>({
	elements: new Set(),
	cb(x, add) {
		if (add) this.elements.add(x);
		else this.elements.delete(x);
	},
});

export function PuzzleOutline(
	{ sections }: {
		sections: readonly Readonly<{ name: ComponentChildren; id: string }>[];
	},
) {
	const [current, setCurrent] = useState(0);
	const ctx = useContext(ExpandedEditorContext);

	useEffect(() => {
		const observer = new IntersectionObserver(() => {
			for (const { id, i } of sections.map((v, i) => ({ ...v, i }))) {
				const el = document.getElementById(id);
				if (el && el.offsetTop+el.offsetHeight > window.scrollY) {
					setCurrent(i);
					break;
				}
			}
		});
		sections.map(v => document.getElementById(v.id)).forEach(x => {
			if (x) observer.observe(x);
		});
		return () => {
			observer.disconnect();
		};
	}, [sections]);

	const divRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const div = divRef.current;
		if (!div) return;

		const visible = new Map<Element, boolean>();
		let lastAfterI = -1;
		const fSync = () => {
			const ps = [...ctx.elements.values()].map(e => {
				const p = assertNotNull(
					e.parentElement,
					"editor should have parent",
				) as HTMLDivElement;
				if (!p.checkVisibility()) return null;
				let eo: Element | null = p, o = 0;
				while (eo instanceof HTMLElement) {
					o += eo.offsetTop;
					eo = eo.offsetParent;
				}
				return { e: p, o, v: visible.get(e) == true };
			}).filter(x => x != null).sort((a, b) => a.o-b.o);

			const ptop = div.getBoundingClientRect().top;

			// scroll by itself isnt precise enough and that threshold sometimes triggers separately from intersection observers
			const afterIRaw = ps.findIndex(x => x.o >= window.scrollY || x.v);
			const afterI = afterIRaw == -1 ? ps.length : afterIRaw;
			const op = assertNotNull(
				div.parentElement,
				"should have parent",
			) as HTMLBodyElement;

			const after = ps[afterI], before = ps[afterI-1];
			const hide = before != null && after != null
				&& after.o-(before.o+before.e.offsetHeight) < div.offsetHeight;

			if (hide) {
				div.style.opacity = "0";
			} else {
				div.style.marginTop = div.style.marginBottom = "";
				if (after) {
					const bottom = op.offsetHeight+op.offsetTop-after.o;
					div.style.marginBottom = `${bottom}px`;
				}
				if (before) {
					const top = before.o+before.e.offsetHeight-op.offsetTop;
					div.style.marginTop = `${top}px`;
				}

				const ntop = div.getBoundingClientRect().top;
				// ptop!=ntop a lot when marginbottom changes in response to document height change, and presumably doesn't relayout quickly enough (collapse?)... oh well. if this should be fixed, maybe debounce total doc height idk
				if (Math.abs(ptop-ntop) > 5 && lastAfterI != afterI) {
					div.getAnimations().forEach(x => {
						x.cancel();
					});
					div.animate([{ opacity: 0 }, { opacity: .5 }], {
						duration: 300,
						easing: "ease-out",
					});
					lastAfterI = afterI;
				}
				div.style.opacity = "";
			}
		};

		const f = () => {
			requestAnimationFrame(fSync);
		};

		const resize = new ResizeObserver(f);
		const intersection = new IntersectionObserver(entries => {
			entries.forEach(x => {
				visible.set(x.target, x.isIntersecting);
			});
			f();
		}, { scrollMargin: "5px" });

		const oldCb = ctx.cb;
		const cb = (x: HTMLDivElement, add: boolean) => {
			const p = assertNotNull(x.parentElement, "editor should have parent");
			if (add) {
				ctx.elements.add(x);
				resize.observe(p);
				intersection.observe(x);
			} else {
				ctx.elements.delete(x);
				resize.unobserve(p);
				intersection.unobserve(x);
			}
			f();
		};

		fSync();

		ctx.cb = cb;
		return () => {
			if (ctx.cb != cb) throw new Error("expected callback to be the same");
			ctx.cb = oldCb;

			resize.disconnect();
			intersection.disconnect();
		};
	}, [ctx]);

	return (
		<div
			className={clsx(
				"sticky top-10 mt-5 hidden flex-[0.6] pt-5 pb-8 opacity-50 transition-opacity duration-300 hover:opacity-100 lg:block",
				POINTER_CLASS,
			)}
			ref={divRef}>
			<h4 className={clsx(SMALL_SECTION_TITLE_CLASS, "mb-3")}>Outline</h4>
			<ul>
				{sections.map(({ name, id }, i) => {
					const d = Math.abs(i-current);
					const dist = 10/(1+.7*d*d);
					return (
						<li key={id}>
							<a
								className="group flex min-h-6 items-center bg-linear-to-r transition-colors duration-300 hover:from-accent/20 hover:to-accent/50"
								href={`#${id}`}>
								<span
									className={clsx(
										LEAD_TEXT_CLASS,
										"block p-0.5 pl-1 transition duration-500",
										i == current ? "text-accent" : "text-mid",
									)}
									style={{ transform: `translateX(${dist}px)` }}>
									{i == current
										? (
											<ChevronRightIcon className="-mx-1 mb-1 inline size-4 stroke-3" />
										)
										: "-"} {name}
								</span>
							</a>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

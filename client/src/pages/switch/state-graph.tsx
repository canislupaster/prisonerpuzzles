import { Button, Card, SMALL_TITLE_CLASS } from "@/client/src/ui";
import type { StateMap } from "@/shared/puzzle-types";
import clsx from "clsx";
import cytoscape, {
	type Core,
	type EdgeSingular,
	type NodeSingular,
} from "cytoscape";
import cola from "cytoscape-cola";
import { InfoIcon, LockIcon, MaximizeIcon } from "lucide-preact";
import { useEffect, useRef, useState } from "preact/hooks";

cytoscape.use(cola);

// cytoscape doesn't accept oklch, so just hardcode hex even though these are
// identical to certain tailwind colors
const SWITCH_OFF_COLOR = "#ff6467";
const SWITCH_ON_COLOR = "#7bf1a8";
const START_SIGNAL_COLOR = "#0084d1";

function getEdgeLabel(edge: EdgeSingular) {
	const input = edge.data("input") as number;
	const output = edge.data("output") as number | "signal";
	// so it works w/ self loops
	const ctrl = edge.isLoop()
		? edge.controlPoints() as cytoscape.Position[] | null
		: null;
	return (ctrl?.[1]?.x ?? edge.sourceEndpoint().x)
			> (ctrl?.[2]?.x ?? edge.targetEndpoint().x)
		? `${output} ← ${input}`
		: `${input} → ${output}`;
}

export function StateGraph(
	{ state, selectedId, setSelectedId }: {
		state: StateMap;
		selectedId: number | null;
		setSelectedId: (x: number | null) => void;
	},
) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [locked, setLocked] = useState(true);
	const [graph, setGraph] = useState<Core | null>(null);

	useEffect(() => {
		if (graph == null) return;
		const onTap = (event: cytoscape.EventObject) => {
			const target = event.target as NodeSingular | EdgeSingular;
			setSelectedId(
				event.target !== graph && target.isNode() && target.id() != "signal"
					? Number(target.id())
					: null,
			);
		};
		graph.on("tap", onTap);
		return () => {
			graph.off("tap", onTap);
		};
	}, [graph, setSelectedId]);

	useEffect(() => {
		if (graph == null || selectedId == null || containerRef.current == null) {
			return;
		}
		const node = graph.$id(`${selectedId}`);
		if (node.empty()) return;
		const theme = getComputedStyle(containerRef.current);
		const accent = theme.getPropertyValue("--color-accent");
		const nodeBackground = theme.getPropertyValue("--color-nearblack");

		graph.stop().animate({ center: { eles: node }, zoom: 2 }, {
			duration: 400,
			easing: "ease-in-out-cubic",
		});

		let stop = false;
		void (async () => {
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
			for (let i = 0; !stop || i%2 == 1; i++) {
				await new Promise<void>(res =>
					node.animate({
						style: { "background-color": i%2 == 0 ? accent : nodeBackground },
						duration: 800,
						complete: res,
					})
				);
			}
		})();

		return () => {
			stop = true;
		};
	}, [graph, selectedId]);

	useEffect(() => {
		if (graph == null || !locked) return;
		let frame: number | null = null;
		const fit = () => {
			if (frame != null) return;
			frame = requestAnimationFrame(() => {
				frame = null;
				graph.fit(undefined, 50);
			});
		};

		graph.on("position", "node", fit);
		graph.on("resize", fit);
		fit();

		return () => {
			if (frame != null) cancelAnimationFrame(frame);
			graph.off("position", "node", fit);
			graph.off("resize", fit);
		};
	}, [graph, locked]);

	useEffect(() => {
		if (containerRef.current == null) return;
		const theme = getComputedStyle(containerRef.current);

		const cy = cytoscape({
			container: containerRef.current,
			elements: [
				...state.map((_, state) => ({ data: { id: `${state}` } })),
				{ data: { id: "signal" } },
				...state.flatMap((transitions, state) =>
					[transitions.off, transitions.on].map((transition, input) => ({
						data: {
							id: `${state}-${input}`,
							input,
							output: transition.type == "signal"
								? "signal"
								: transition.newSwitchState
								? 1
								: 0,
							source: `${state}`,
							target: transition.type == "signal"
								? "signal"
								: `${transition.state}`,
							label: "",
						},
						classes: input == 0 ? "off" : "on",
					}))
				),
			],
			layout: { name: "preset" },
			style: [{
				selector: "node",
				style: {
					label: "data(id)",
					"background-color": theme.getPropertyValue("--color-nearblack"),
					"border-color": theme.getPropertyValue("--color-mid"),
					"border-width": 1,
					color: theme.color,
					"text-valign": "center",
					"font-size": 14,
					"font-family": theme.fontFamily,
					width: 46,
					height: 46,
				},
			}, {
				selector: "node[id = \"0\"]",
				style: { "background-color": START_SIGNAL_COLOR, label: "start" },
			}, {
				selector: "node[id = \"signal\"]",
				style: {
					"background-color": START_SIGNAL_COLOR,
					width: 64,
					height: 64,
				},
			}, {
				selector: "edge",
				style: {
					label: "data(label)",
					"curve-style": "bezier",
					"target-arrow-shape": "triangle",
					width: 1.5,
					"font-size": 12,
					"font-family": theme.fontFamily,
					"text-rotation": "autorotate",
					"text-background-opacity": 1,
					"text-background-padding": "3px",
				},
			}, {
				selector: ".off",
				style: {
					"line-color": SWITCH_OFF_COLOR,
					"target-arrow-color": SWITCH_OFF_COLOR,
					color: SWITCH_OFF_COLOR,
				},
			}, {
				selector: ".on",
				style: {
					"line-color": SWITCH_ON_COLOR,
					"target-arrow-color": SWITCH_ON_COLOR,
					color: SWITCH_ON_COLOR,
				},
			}],
			maxZoom: 10,
		});

		const layoutOptions = {
			name: "cola",
			animate: true,
			infinite: true,
			fit: false,
			randomize: true,
			edgeLength: 160,
		};

		cy.on("dragpan scrollzoom pinchzoom", () => {
			setLocked(false);
		});
		cy.on("position", "node", event => {
			const node = event.target as NodeSingular;
			node.connectedEdges().forEach(edge => {
				const label = getEdgeLabel(edge);
				if (edge.style("label") != label) edge.style("label", label);
			});
		});

		let frame: number | null, lt: number | null = null;
		const animViewport = (t: number) => {
			const { w, h, x1, y1 } = cy.elements().boundingBox();
			// lmao forbidden fruit ( https://github.com/cytoscape/cytoscape.js/issues/2373 )
			const extent = cy.extent();

			const dx = extent.x1+extent.w/2-x1-w/2;
			const dy = extent.y1+extent.h/2-y1-h/2;
			const rw = Math.max(extent.w, w);
			const rh = Math.max(extent.h, h);
			const dpx = 1-Math.exp(-Math.max(Math.abs(dx)-rw/2, 0)/rw);
			const dpy = 1-Math.exp(-Math.max(Math.abs(dy)-rh/2, 0)/rh);
			const dz = Math.max(w, h)/Math.max(extent.w, extent.h);
			const dpz = Math.max(.3-dz, 0);

			if ((dpz > 0 || dpy > 0 || dpx > 0) && !cy.animated()) {
				frame = requestAnimationFrame(animViewport);
				if (lt != null) {
					const dt = 1-Math.exp(-(t-lt)*.002);
					const zoom = cy.zoom();
					const pan = cy.pan();
					cy.viewport({
						pan: { x: pan.x+dpx*dx*zoom*dt, y: pan.y+dpy*dy*zoom*dt },
						zoom: zoom+dpz*dt,
					});
				}
				lt = t;
			} else {
				lt = null;
				frame = null;
			}
		};

		cy.on("viewport", () => {
			if (frame == null) {
				animViewport(performance.now());
			}
		});

		const layout = cy.layout(layoutOptions);
		layout.one("layoutready", () => {
			cy.fit(undefined, 50);
		});
		layout.run();
		setGraph(cy);

		const observer = new ResizeObserver(() => {
			cy.resize();
		});
		observer.observe(containerRef.current);

		return () => {
			if (frame != null) cancelAnimationFrame(frame);
			observer.disconnect();
			layout.stop();
			cy.destroy();
			setGraph(null);
		};
	}, [state]);

	return (
		<>
			<h4 className={clsx("mx-auto w-fit py-2", SMALL_TITLE_CLASS)}>
				Prisoner state graph
			</h4>
			{state.length > 100
				? (
					<Card className="flex items-end justify-center gap-2">
						<InfoIcon />
						This graph is a bit big, rendering disabled.
					</Card>
				)
				: (
					<div class="relative border border-subtle font-body text-offwhite">
						<div className="absolute top-4 right-4 z-10 flex gap-2">
							<Button type="button" onClick={() => {
								if (graph == null) return;
								graph.stop().animate({
									fit: { eles: graph.elements(), padding: 50 },
									complete() {
										setLocked(true);
									},
								}, { duration: 400, easing: "ease-in-out-cubic" });
							}} icon={locked ? LockIcon : MaximizeIcon} iconClassName="mb-0.5">
								Fit graph
							</Button>
						</div>
						<div class="h-[65vh] min-h-96" ref={containerRef} role="img"
							aria-label="Prisoner state graph" />
					</div>
				)}
		</>
	);
}

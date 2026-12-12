import type {
	MemberPointer,
	MemberPointerPosition,
	MemberSelection,
} from "@/shared/api";
import { assertNotNull } from "@/shared/util";
import {
	type MutableRef,
	useContext,
	useEffect,
	useRef,
	useState,
} from "preact/hooks";
import { Fragment } from "preact/jsx-runtime";
import { useStore } from "zustand";
import { CLIENT_STATE, useRoomUpdater } from "./api";
import { EDITOR_ID_DATASET_KEY, POINTER_CLASS } from "./constants";
import type { Editor } from "./editor";
import { EditorContext } from "./editor-provider";

const TRANSITION_DISTANCE = 32;
const UPDATE_DEBOUNCE_MS = 200;

type Rect = Readonly<
	{ bottom: number; left: number; right: number; top: number }
>;

function clamp(value: number) {
	return Math.max(0, Math.min(1, value));
}

const passthrough = (node: Node) => !(node instanceof HTMLDivElement);

function toPath(
	container: HTMLElement,
	target: Node,
): [HTMLElement, Node, number[]] | null {
	let path: number[] = [];
	let node: Node | null = target;
	let end = target;
	while (node != container) {
		if (node instanceof HTMLElement && node.classList.contains(POINTER_CLASS)) {
			return [node, end, path.reverse()];
		}

		if (!passthrough(node)) {
			path = [];
			end = node;
		}

		const parent: Node | null = node.parentNode;
		if (parent == null) return null;
		let i = 0;
		for (const v of parent.childNodes.values()) {
			if (v == node) break;
			i++;
		}
		path.push(i);
		node = parent;
	}
	return null;
}

function fromPath(
	container: HTMLElement,
	pos: Readonly<{ root: number; path: readonly number[] }>,
) {
	let node: Node | null = container.getElementsByClassName(POINTER_CLASS).item(
		pos.root,
	);
	for (const idx of pos.path) {
		if (!node) continue;
		node = node.childNodes.item(idx);
	}
	return node;
}

function distanceFromRect({ x, y }: PointerEvent, rect: Rect) {
	const dx = Math.max(rect.left-x, 0, x-rect.right);
	const dy = Math.max(rect.top-y, 0, y-rect.bottom);
	const insideDist = Math.min(
		x-rect.left,
		rect.right-x,
		y-rect.top,
		rect.bottom-y,
	);
	return Math.min(Math.hypot(dx, dy), -insideDist);
}

function rectWeight(sample: PointerEvent, rect: Rect | null) {
	return rect == null
		? 1
		: 1-clamp(distanceFromRect(sample, rect)/TRANSITION_DISTANCE);
}

function offsetToRect(node: Node, offset: number) {
	try {
		const range = new Range();
		range.setStart(node, offset);
		range.setEnd(node, offset+1);
		return range.getBoundingClientRect();
	} catch (_err) {
		return null;
	}
}

function pointerPositions(
	sample: PointerEvent,
	container: HTMLElement,
	editor: Editor | null,
): MemberPointer {
	const caret = document.caretPositionFromPoint(sample.x, sample.y);
	const target = caret == null ? sample.target : caret.offsetNode;
	if (target == null || !(target instanceof Node)) return null;

	const path = toPath(container, target);
	if (path == null) return null;

	const [pathStart, pathEnd, pathIdx] = path;
	const rootIndex = [...container.getElementsByClassName(POINTER_CLASS)]
		.indexOf(pathStart);

	const rect = pathStart.getBoundingClientRect();
	const weight = rectWeight(sample, rect);
	const positions: MemberPointerPosition[] = [];
	if (weight > 0) {
		positions.push({
			type: "block",
			root: rootIndex,
			path: [],
			coords: [
				clamp((sample.x-rect.left)/rect.width),
				clamp((sample.y-rect.top)/rect.height),
			],
			weight,
		});
	}

	if (pathEnd instanceof HTMLElement) {
		const rect = pathEnd.getBoundingClientRect();
		const weight = rectWeight(sample, rect);
		if (weight > 0) {
			positions.push({
				type: "block",
				root: rootIndex,
				path: pathIdx,
				coords: [
					clamp((sample.x-rect.left)/rect.width),
					clamp((sample.y-rect.top)/rect.height),
				],
				weight,
			});
		}
	}
	if (
		pathEnd instanceof HTMLElement
		&& pathEnd.dataset[EDITOR_ID_DATASET_KEY] != null
	) {
		const editorId = pathEnd.dataset[EDITOR_ID_DATASET_KEY];
		const view = editor?.get(editorId, {});
		const offset = view?.posAtCoords(sample, false);
		const coords = offset != null ? view?.coordsAtPos(offset) : null;
		if (offset != null && coords != null) {
			positions.push({
				type: "inline",
				root: rootIndex,
				path: pathIdx,
				offset,
				weight: 1,
				coords: [sample.x-coords.left, sample.y-coords.top],
			});
		}
	} else if (pathEnd == caret?.offsetNode) {
		const coords = offsetToRect(pathEnd, caret.offset);
		if (coords != null) {
			positions.push({
				type: "inline",
				offset: caret.offset,
				weight: rectWeight(sample, coords),
				root: rootIndex,
				path: pathIdx,
				coords: [sample.x-coords.left, sample.y-coords.top],
			});
		}
	}

	return positions.length == 0 ? null : positions;
}

function locatePositions(
	positions: readonly MemberPointerPosition[],
	container: HTMLElement,
	editor: Editor | null,
): { x: number; y: number } | null {
	let out: { x: number; y: number; weight: number } | null = null;
	for (const pos of positions) {
		const node = fromPath(container, pos);
		if (!node) continue;
		let clientCoords: [number, number];
		if (pos.type == "block") {
			if (!(node instanceof HTMLElement)) continue;
			const rect = node.getBoundingClientRect();
			clientCoords = [
				rect.left+pos.coords[0]*rect.width,
				rect.top+pos.coords[1]*rect.height,
			];
		} else {
			let rect: Rect | null | undefined;
			if (
				node instanceof HTMLElement
				&& node.dataset[EDITOR_ID_DATASET_KEY] != null
			) {
				const editorId = node.dataset[EDITOR_ID_DATASET_KEY];
				const view = editor?.get(editorId, {});
				rect = view?.coordsAtPos(Math.min(pos.offset, view.state.doc.length));
			} else {
				rect = offsetToRect(node, pos.offset);
			}

			if (!rect) continue;
			clientCoords = [rect.left+pos.coords[0], rect.top+pos.coords[1]];
		}

		if (!out) out = { x: 0, y: 0, weight: 0 };
		out = {
			x: (1-pos.weight)*out.x+pos.weight*clientCoords[0],
			y: (1-pos.weight)*out.y+pos.weight*clientCoords[1],
			weight: (1-pos.weight)*out.weight+pos.weight,
		};
	}

	if (out) {
		return {
			x: window.scrollX+out.x/out.weight,
			y: window.scrollY+out.y/out.weight,
		};
	}
	return null;
}

class PointerUpdater extends DisposableStack {
	private timeout: number | null = null;
	private sample: PointerEvent | null = null;

	constructor(
		private readonly setPointer: (pointer: MemberPointer) => void,
		private readonly setSelection: (pointer: MemberSelection) => void,
		private readonly container: HTMLElement,
		private readonly editor: Editor | null,
	) {
		super();

		const move = (event: PointerEvent | null) => {
			this.sample = event;
			if (this.timeout == null) {
				this.timeout = window.setTimeout(() => {
					this.timeout = null;
					this.update();
				}, UPDATE_DEBOUNCE_MS);
			}
		};

		const clear = () => {
			move(null);
		};

		const selectCb = () => {
			const selection = document.getSelection();
			if (
				selection?.type != "Range"
				|| !selection.anchorNode || !selection.focusNode
				|| !container.contains(selection.focusNode)
				|| !container.contains(selection.anchorNode)
			) {
				this.setSelection(null);
				return;
			}

			const a = toPath(container, selection.anchorNode);
			const b = toPath(container, selection.focusNode);
			// only allow selections within one `pointers` element...
			if (
				!a || !b || a[0] != b[0] || [a, b].some(x =>
					x[1] instanceof HTMLElement
					&& x[1].dataset[EDITOR_ID_DATASET_KEY] != null
				)
			) {
				this.setSelection(null);
				return;
			}
			const rootIndex = [...container.getElementsByClassName(POINTER_CLASS)]
				.indexOf(a[0]);
			const anchorOffset = a[1] == selection.anchorNode
				? selection.anchorOffset
				: null;
			const focusOffset = b[1] == selection.focusNode
				? selection.focusOffset
				: null;
			this.setSelection({
				root: rootIndex,
				fromPath: a[2],
				toPath: b[2],
				fromOffset: anchorOffset,
				toOffset: focusOffset,
			});
		};

		container.addEventListener("pointermove", move, { passive: true });
		container.addEventListener("pointerleave", clear);
		document.addEventListener("selectionchange", selectCb, { passive: true });
		window.addEventListener("blur", clear);

		this.defer(() => {
			container.removeEventListener("pointermove", move);
			container.removeEventListener("pointerleave", clear);
			document.removeEventListener("selectionchange", selectCb);
			window.removeEventListener("blur", clear);
			if (this.timeout != null) {
				clearTimeout(this.timeout);
			}
			this.setPointer(null);
		});
	}

	private update() {
		this.setPointer(
			this.sample
				? pointerPositions(this.sample, this.container, this.editor)
				: null,
		);
	}
}

function usePointerUpdaters(rootRef: MutableRef<HTMLElement | null>) {
	const editor = useContext(EditorContext)?.editor ?? null;
	// already throttled above
	const { start: updatePointer } = useRoomUpdater({ noThrottle: true });
	const { start: updateSelection } = useRoomUpdater({ noThrottle: true });
	const isActive = useStore(CLIENT_STATE, x => x.active() != null);
	useEffect(() => {
		if (!isActive) return;
		let lastPointer: MemberPointer = null;
		let lastSelection: MemberSelection = null;
		const pointers = new PointerUpdater(
			pointer => {
				// really only works when it stays null
				if (lastPointer == pointer) return;
				lastPointer = pointer;

				updatePointer(room => ({
					type: "setPointer",
					pointer,
					id: room.clientId,
				}));
			},
			selection => {
				// same thing here
				if (selection == lastSelection) return;
				lastSelection = selection;
				updateSelection(room => ({
					type: "setSelection",
					selection,
					id: room.clientId,
				}));
			},
			assertNotNull(rootRef.current, "root ref not set"),
			editor,
		);
		return () => {
			pointers.dispose();
		};
	}, [editor, isActive, rootRef, updatePointer, updateSelection]);
}

function arrowPoints(vel: number) {
	return [[1, 0], [-Math.SQRT1_2, Math.SQRT1_2], [
		-Math.SQRT1_2+Math.min(.2+vel/10, .8),
		0,
	], [-Math.SQRT1_2, -Math.SQRT1_2]] as const;
}

// todo optimize import
export function Pointers(
	{ rootRef }: { rootRef: MutableRef<HTMLElement | null> },
) {
	usePointerUpdaters(rootRef);

	const divRef = useRef<HTMLDivElement>(null);
	const numMembers = useStore(
		CLIENT_STATE,
		x => x.active()?.state.memberInfo.size,
	);
	const shouldSynchronize = numMembers != null && numMembers >= 2;
	const editor = useContext(EditorContext)?.editor ?? null;
	const memberIdStateRef = useRef(
		new Map<
			number,
			{
				canvas: HTMLCanvasElement;
				lx: number;
				ly: number;
				sx: number;
				sy: number;
				dirX: number;
				dirY: number;
				vel: number;
			}
		>(),
	);

	// snapshot which only changes if selection changes
	const [memberSelections, setMemberSelections] = useState<
		readonly Readonly<{ id: number; rects: readonly Rect[] }>[]
	>([]);
	useEffect(() => {
		if (!shouldSynchronize) return;

		const container = assertNotNull(rootRef.current, "root ref unset");
		return CLIENT_STATE.subscribe(
			x => x.active()?.state.memberPointers,
			selections => {
				const clientId = CLIENT_STATE.getState().room?.clientId;
				const newSelections = [...selections ?? []].map(
					([id, { selection }]) => {
						if (!selection || id == clientId) return null;
						let a = fromPath(container, {
							root: selection.root,
							path: selection.fromPath,
						});
						let b = fromPath(container, {
							root: selection.root,
							path: selection.toPath,
						});
						if (!a || !b) return null;
						// yeah selection direction is always none for me, so imma just do this
						let aOff = selection.fromOffset;
						let bOff = selection.toOffset;
						const range = new Range();
						try {
							for (let i = 0; i <= 1; i++) {
								if (aOff == null) {
									range.setStartBefore(a);
								} else {
									range.setStart(a, aOff);
								}
								if (bOff == null) {
									range.setEndAfter(b);
								} else {
									range.setEnd(b, bOff);
								}
								if (!range.collapsed) break;
								[a, aOff, b, bOff] = [b, bOff, a, aOff];
							}
						} catch (_err) {
							return null;
						}
						const rects = [...range.getClientRects()].map(v => ({
							top: v.top+window.scrollY,
							left: v.left+window.scrollX,
							right: v.right+window.scrollX,
							bottom: v.bottom+window.scrollY,
						}));
						return { id, rects } satisfies (typeof memberSelections)[number];
					},
				);
				setMemberSelections(newSelections.filter(x => x != null));
			},
			{
				equalityFn: (a, b) =>
					a == b
					|| new Set(a?.entries().map(x => x[1].selection)).symmetricDifference(
							new Set(
								b?.entries().map(x => x[1].selection),
							),
						).size == 0,
				fireImmediately: true,
			},
		);
	}, [rootRef, shouldSynchronize]);

	const memberInfos = useStore(CLIENT_STATE, x => x.active()?.state.memberInfo);

	useEffect(() => {
		if (!shouldSynchronize) return;

		const memberIdState = memberIdStateRef.current;
		const container = assertNotNull(rootRef.current, "root ref unset");
		const div = assertNotNull(divRef.current, "ref not initialized");
		// if we don't cache then e.g. editor offsets will get out of date. of course
		// it should be mapped thru editor updates ideally but fuck that. obviously
		// unreliable when people join/leave, i dont really care..
		const positionMap = new WeakMap<
			NonNullable<MemberPointer>,
			{ x: number; y: number }
		>();
		let lt: number | null = null;

		const req = () =>
			requestAnimationFrame(t => {
				const dt = Math.exp(.004*((lt ?? t)-t));
				lt = t;
				const room = CLIENT_STATE.getState().active();
				const pointerInfos = [...room?.state.memberPointers ?? []].map(
					([id, { pointer }]) => {
						const member = room?.state.memberInfo.get(id);
						if (pointer == null || !member || id == room?.clientId) return null;
						const position = positionMap.get(pointer)
							?? locatePositions(pointer, container, editor);
						if (!position) {
							return null;
						}
						positionMap.set(pointer, position);
						return { id, color: member.color, position };
					},
				).filter(x => x != null);

				const ids = new Set(pointerInfos.map(({ id }) => id));
				for (const [stateId, info] of memberIdState.entries()) {
					if (!ids.has(stateId)) {
						memberIdState.delete(stateId);
						info.canvas.remove();
					}
				}

				for (const { id, color, position } of pointerInfos) {
					const info = memberIdState.getOrInsertComputed(id, () => {
						const canvas = document.createElement("canvas");
						canvas.width = canvas.height = 35;
						canvas.classList.add("member-pointer-canvas");
						div.appendChild(canvas);
						return {
							canvas,
							lx: position.x,
							ly: position.y,
							sx: position.x,
							sy: position.y,
							dirX: 0,
							dirY: 0,
							vel: 0,
						};
					});

					const dx = position.x-info.lx, dy = position.y-info.ly;
					const mag = Math.hypot(dx, dy);
					const dirDecay = 1-(1-dt)*Math.min(80*mag, 1);

					info.vel = info.vel*dt+mag;
					info.dirX = info.dirX*dirDecay+dx;
					info.dirY = info.dirY*dirDecay+dy;
					info.lx = position.x;
					info.ly = position.y;
					info.sx = info.sx*dt+(1-dt)*position.x;
					info.sy = info.sy*dt+(1-dt)*position.y;

					info.canvas.style.top = `${info.sy-info.canvas.height/2}px`;
					info.canvas.style.left = `${info.sx-info.canvas.width/2}px`;

					const ctx = assertNotNull(info.canvas.getContext("2d"), "no ctx");
					ctx.fillStyle = color;

					ctx.resetTransform();
					ctx.scale(info.canvas.width/2, info.canvas.height/2);
					ctx.translate(1, 1);
					ctx.clearRect(-1, -1, 2, 2);
					const dirAngle = Math.atan2(info.dirY, info.dirX);
					ctx.rotate(dirAngle);
					const points = arrowPoints(info.vel);

					ctx.beginPath();
					for (const [x, y] of points) ctx.lineTo(x, y);
					ctx.fill();
				}

				frame = req();
			});
		let frame = req();

		return () => {
			cancelAnimationFrame(frame);
		};
	}, [editor, rootRef, shouldSynchronize]);

	return shouldSynchronize && (
		<>
			<div className="z-15 overflow-visible" inert ref={divRef} />
			<div className="z-20 overflow-visible" inert>
				{memberSelections.map(({ id, rects }) => {
					const info = memberInfos?.get(id);
					if (!info) return;
					return (
						<Fragment key={id}>
							{rects.map((rect, i) => (
								<div className="absolute overflow-visible"
									style={{
										width: `${rect.right-rect.left}px`,
										height: `${rect.bottom-rect.top}px`,
										left: `${rect.left}px`,
										top: `${rect.top}px`,
										backgroundColor: `alpha(from ${info.color} / 25%)`,
									}} // eslint-disable-next-line @eslint-react/no-array-index-key
									key={i}>
									{i == 0 && (
										<span
											className="relative -top-7 z-80 animate-fade-in rounded-t-md p-1 px-2 pt-1.5 whitespace-nowrap"
											style={{ backgroundColor: info.color }}>
											{info.emoji} {info.name}
										</span>
									)}
								</div>
							))}
						</Fragment>
					);
				})}
			</div>
		</>
	);
}

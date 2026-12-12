import {
	type AppEditorState,
	DEFAULT_EDITOR_STATE,
	type EditorRunState,
	type EditorUpdate,
	type RoomMember,
	type RoomUpdate,
} from "@/shared/api";
import { acceptCompletion } from "@codemirror/autocomplete";
import {
	collab,
	getSyncedVersion,
	rebaseUpdates,
	receiveUpdates,
	sendableUpdates,
	type Update,
} from "@codemirror/collab";
import { indentLess, indentMore } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { linter } from "@codemirror/lint";
import {
	type ChangeDesc,
	ChangeSet,
	EditorState,
	MapMode,
	RangeSet,
	SelectionRange,
	StateEffect,
	StateField,
	Transaction,
	type TransactionSpec,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	gutter,
	GutterMarker,
	keymap,
	tooltips,
	WidgetType,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import "./editor.css";
import { pythonValueToString } from "@/shared/puzzle-types";
import { assertNotNull, fill } from "@/shared/util";
import { trackEvent } from "./analytics";
import { CLIENT_STATE, isLeader, shouldSendUpdates } from "./api";
import type { PyrightEditor, PyrightLspClient } from "./pyright-lsp-client";
import { showPythonValue } from "./python-values";

const SYNTAX_THEME = HighlightStyle.define([
	{ tag: tags.comment, color: "var(--editor-muted)", fontStyle: "italic" },
	{ tag: tags.variableName, color: "var(--editor-yellow)" },
	{ tag: tags.typeName, color: "var(--editor-cyan)" },
	{
		tag: [tags.string, tags.special(tags.brace)],
		color: "var(--editor-accent)",
	},
	{ tag: tags.number, color: "var(--editor-magenta)" },
	{ tag: [tags.bool, tags.null], color: "var(--editor-cyan)" },
	{ tag: tags.operator, color: "var(--editor-bright)" },
	{ tag: tags.keyword, color: "var(--editor-magenta)" },
	{ tag: tags.className, color: "var(--editor-yellow)" },
	{ tag: tags.punctuation, color: "var(--editor-bright)" },
	{ tag: tags.invalid, color: "var(--editor-error)" },
]);

const EDITOR_EXTENSIONS = [
	basicSetup,
	EditorView.darkTheme.of(true),
	syntaxHighlighting(SYNTAX_THEME),
	linter(null),
];

const PAST_UPDATE_LIMIT = 1000;
const THROTTLE_SEND = 200;

type EditorMemberState = Readonly<
	{
		selections: ReadonlyMap<
			number,
			{ lineStart: number; selection: SelectionRange }
		>;
		members: ReadonlyMap<number, RoomMember>;
	}
>;

// this effect is shared but set editor members is only called when full room
// state members changes
type SetEditorSelection = Readonly<{ id: number; selection: SelectionRange }>;
const SET_EDITOR_SELECTION = StateEffect.define<SetEditorSelection>({
	map(value, mapping) {
		return { selection: value.selection.map(mapping), id: value.id };
	},
});
const SET_EDITOR_MEMBERS = StateEffect.define<
	ReadonlyMap<number, RoomMember>
>();
export type CodeMirrorRunState = Readonly<EditorRunState | null>;
const SET_EDITOR_RUN_STATE = StateEffect.define<CodeMirrorRunState>();

const EDITOR_CURSORS_FIELD = StateField.define<EditorMemberState>({
	create() {
		return { selections: new Map(), members: new Map() };
	},
	update(value, transaction) {
		const fromSelectionRange = (selection: SelectionRange) => {
			return {
				selection,
				lineStart: transaction.newDoc.lineAt(selection.head).from,
			};
		};

		const changes = transaction.changes;
		const newSelections = new Map(
			value.selections.entries().map(([id, selection]) => {
				return [id, fromSelectionRange(selection.selection.map(changes.desc))];
			}),
		);
		let newMembers = value.members;

		for (const effect of transaction.effects) {
			if (effect.is(SET_EDITOR_SELECTION)) {
				newSelections.set(
					effect.value.id,
					fromSelectionRange(effect.value.selection),
				);
			}
			if (effect.is(SET_EDITOR_MEMBERS)) {
				newMembers = effect.value;
			}
		}

		return { selections: newSelections, members: newMembers };
	},
	provide(field) {
		return [EditorView.decorations.computeN([field], state => {
			const value = state.field(field);
			return [...value.members.entries()].flatMap(([id, member]) => {
				const memberSelection = value.selections.get(id);
				if (!memberSelection) return [];
				const { selection, lineStart } = memberSelection;

				const res: DecorationSet[] = [];
				if (selection.from != selection.to) {
					res.push(
						RangeSet.of([{
							from: selection.from,
							to: selection.to,
							value: Decoration.mark({
								class: "cm-collab-member-selection",
								attributes: { "data-color": member.color },
							}),
						}]),
					);
				}

				const offset = selection.head;
				res.push(
					RangeSet.of([{
						from: offset,
						to: offset,
						value: Decoration.widget({
							widget: new class extends WidgetType {
								offset = offset;
								member = member;
								eq(widget: this): boolean {
									return offset == widget.offset && member == widget.member;
								}
								toDOM() {
									const span = document.createElement("span");
									span.classList.add("cm-collab-cursor");
									span.dataset["color"] = member.color;
									return span;
								}
							}(),
						}),
					}]),
				);

				res.push(
					RangeSet.of([{
						from: lineStart,
						to: lineStart,
						value: Decoration.widget({
							block: true,
							widget: new class extends WidgetType {
								member = member;
								eq(widget: typeof this): boolean {
									return widget.member == this.member;
								}
								toDOM() {
									const span = document.createElement("span");
									span.classList.add("cm-collab-member-widget");
									span.dataset["color"] = member.color;
									span.innerText = `${member.emoji} ${member.name}`;
									return span;
								}
							}(),
						}),
					}]),
				);

				return res;
			});
		})];
	},
});

const EDITOR_RUN_STATE_FIELD = StateField.define<CodeMirrorRunState | null>({
	create() {
		return null;
	},
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(SET_EDITOR_RUN_STATE)) {
				return effect.value;
			}
		}
		return value;
	},
	provide(field) {
		return [
			EditorState.readOnly.compute([field], state => {
				return state.field(field) != null;
			}),
			EditorView.decorations.computeN(
				[field, "doc"],
				(state): DecorationSet[] => {
					const data = state.field(field);
					if (!data) return [];
					const info = data.stopped?.info;
					const allLocations = Map.groupBy(
						[...info?.frames ?? []].flatMap(frame =>
							[...frame.locations.entries()].flatMap(([line, v]) =>
								[...v.entries()].map(([name, isStore]) => ({
									line,
									name,
									value: frame.values.get(name) ?? info?.globals.get(name),
									isStore,
								}))
							)
						),
						k => k.line,
					);

					const stoppedLine = data.stopped?.info
						?.frames[data.stopped.activeFrame]?.line;
					const ranges = [
						...allLocations.entries().flatMap(([line, locations]) => {
							locations = locations.filter(x => showPythonValue(x.value));
							const mainLocation = locations.find(x => x.isStore)
								?? locations[0];
							if (!mainLocation || line > state.doc.lines) return [];

							const lineEnd = state.doc.line(line).to;
							const widget = Decoration.widget({
								widget: new class extends WidgetType {
									line = line;
									eq(widget: this): boolean {
										return widget.line == this.line;
									}
									toDOM() {
										const span = document.createElement("span");
										span.classList.add("cm-debugger-value");
										span.textContent = `${mainLocation.name} = ${
											pythonValueToString(mainLocation.value)
										}`;
										return span;
									}
								}(),
							}).range(lineEnd, lineEnd);

							return [widget];
						}),
					];

					if (data.lineStats) {
						const total = Math.max(
							[...data.lineStats.values()].reduce((sum, value) => sum+value, 0),
							5000,
						);
						for (const [line, value] of data.lineStats) {
							if (line > state.doc.lines) continue;
							ranges.push(
								Decoration.line({
									attributes: { style: `--line-stats: ${value/total};` },
									class: "cm-line-stats",
								}).range(state.doc.line(line).from),
							);
						}
					}

					if (stoppedLine != null && stoppedLine <= state.doc.lines) {
						ranges.push(
							Decoration.line({ class: "cm-line-stopped" }).range(
								state.doc.line(stoppedLine).from,
							),
						);
					}

					return [RangeSet.of(ranges, true)];
				},
			),
		];
	},
});

function mapBreakpointStart(start: number, changes: ChangeDesc): number | null {
	return changes.mapPos(start, 1, MapMode.TrackDel);
}

const SET_EDITOR_BREAKPOINT = StateEffect.define<
	Readonly<{ start: number; stop: boolean }>
>({
	map(value, mapping) {
		const newStart = mapBreakpointStart(value.start, mapping);
		return newStart == null ? undefined : { start: newStart, stop: value.stop };
	},
});

/** stores line start offsets, not line nos */
const EDITOR_BREAKPOINTS_FIELD = StateField.define<ReadonlySet<number>>({
	create() {
		return new Set<number>();
	},
	update(value, transaction) {
		const toLineStart = (x: number) => transaction.newDoc.lineAt(x).from;
		const length = transaction.startState.doc.length;
		let covered = false;
		transaction.changes.desc.iterChangedRanges((a, b, c, d) => {
			covered ||= a == 0 && c == 0 && b == length && d == length;
		});
		const newValue = new Set(
			value.values().map(x => {
				if (covered) {
					const lineNo = transaction.startState.doc.lineAt(x).number;
					if (lineNo > transaction.newDoc.lines) return null;
					return transaction.newDoc.line(lineNo).from;
				}
				return mapBreakpointStart(x, transaction.changes);
			}).filter(x => x != null).map(toLineStart),
		);
		for (const effect of transaction.effects) {
			if (effect.is(SET_EDITOR_BREAKPOINT)) {
				if (effect.value.stop) newValue.add(toLineStart(effect.value.start));
				else newValue.delete(toLineStart(effect.value.start));
			}
		}
		return newValue;
	},
	provide(field) {
		return [
			EditorView.decorations.compute([field, "doc"], state => {
				return RangeSet.of(
					[...state.field(field).values()].flatMap(start => {
						return [
							Decoration.line({ class: "cm-line-breakpoint" }).range(start),
						];
					}),
					true,
				);
			}),
			gutter({
				class: "cm-gutter-breakpoints",
				lineMarkerChange(update) {
					return update.transactions.some(x =>
						x.effects.some(y => y.is(SET_EDITOR_BREAKPOINT))
					);
				},
				lineMarker(view, line, _otherMarkers) {
					const hasBreakpoint = view.state.field(field).has(line.from);
					return new class extends GutterMarker {
						start = line.from;
						eq(other: typeof this) {
							return this.start == other.start;
						}
						toDOM() {
							const button = document.createElement("button");
							button.classList.add("cm-gutter-breakpoint");
							if (hasBreakpoint) {
								button.classList.add(`cm-gutter-breakpoint-on`);
							}
							button.onclick = () => {
								view.dispatch({
									effects: [
										SET_EDITOR_BREAKPOINT.of({
											start: line.from,
											stop: !hasBreakpoint,
										}),
									],
								});
							};
							return button;
						}
					}();
				},
			}),
		];
	},
});

function serializeUpdate({ changes, effects, clientID }: Update) {
	return {
		changes: changes.toJSON() as unknown,
		clientID,
		effects: (effects ?? []).map(value => {
			if (value.is(SET_EDITOR_SELECTION)) {
				return {
					type: "selection",
					id: value.value.id,
					selection: value.value.selection.toJSON() as unknown,
				} as const;
			}
			if (value.is(SET_EDITOR_BREAKPOINT)) {
				return { type: "breakpoint", value: value.value } as const;
			}
			throw new Error("cannot serialize effect");
		}),
	} as const;
}

function deserializeUpdate(update: unknown): Update {
	const { changes, effects, clientID } = update as ReturnType<
		typeof serializeUpdate
	>;
	return {
		changes: ChangeSet.fromJSON(changes),
		effects: effects.map(v => {
			return v.type == "selection"
				? SET_EDITOR_SELECTION.of({
					selection: SelectionRange.fromJSON(v.selection),
					id: v.id,
				})
				: SET_EDITOR_BREAKPOINT.of(v.value);
		}),
		clientID,
	};
}

/** Per-room CodeMirror editors and Pyright state. */
export class Editor extends DisposableStack {
	readonly setEditorRunStateEffect = SET_EDITOR_RUN_STATE;
	readonly scrollIntoViewEffect = EditorView.scrollIntoView.bind(EditorView);
	readonly names = new Map<string, string>();

	private editors = new Map<string, PyrightEditor>();
	private onEditorFocus: () => void = () => {};
	private onEditorAdded: () => void = () => {};
	private editorUpdates = new Map<
		string,
		{ version: number; updates: Update[] }
	>();
	private throttledUpdateTimeout: number | null = null;
	private updatedEditors = new Set<string>();
	private lsp: PyrightLspClient | null = null;
	private readonly tooltipParent: HTMLDivElement;

	constructor(
		private opt: Readonly<
			{
				roomId: string;
				sendUpdate: (update: RoomUpdate) => void;
				sendRoom: (
					type: "sendRoom" | "sendRoomUpdate",
					msg: EditorUpdate,
				) => void;
			}
		>,
	) {
		super();
		this.defer(() => {
			if (this.throttledUpdateTimeout != null) {
				clearTimeout(this.throttledUpdateTimeout);
			}
		});

		this.defer(() => {
			for (const editor of this.editors.values()) editor.edit.destroy();
		});

		this.defer(CLIENT_STATE.subscribe(x => {
			const room = x.active();
			if (room && room.pendingEditorUpdates.length > 0) {
				this.updateFromEditor();
			}
		}));

		this.tooltipParent = document.createElement("div");
		this.tooltipParent.className = "cm-editor";
		document.body.appendChild(this.tooltipParent);
		this.defer(() => {
			this.tooltipParent.remove();
		});
	}

	/** update app state from CodeMirror. everyone does this. */
	private updateAppEditorState(
		id: string,
		editor: EditorView,
		updater: (old: Omit<AppEditorState, "content">) => Partial<AppEditorState>,
	) {
		CLIENT_STATE.setState(old => {
			if (old.room?.type != "active") return {};
			const current = old.room.state.editors.get(id) ?? DEFAULT_EDITOR_STATE;
			// run this first to apply updates.
			const newState = updater(current);
			return {
				room: {
					...old.room,
					state: {
						...old.room.state,
						editors: new Map(old.room.state.editors).set(id, {
							...current,
							// kinda inefficient given all codemirror does to support massive files,
							// but oh well it should be in localstorage anyways and needs to be sent
							// to new peers...
							content: editor.state.doc.toString(),
							stopSettings: {
								...current.stopSettings,
								lines: new Set(
									editor.state.field(EDITOR_BREAKPOINTS_FIELD).values().map(v =>
										editor.state.doc.lineAt(v).number
									),
								),
							},
							version: this.editorUpdates.get(id)?.version ?? current.version,
							...newState,
						}),
					},
				},
			};
		});
	}

	/** Leader-only update. */
	private pushUpdate(
		{ editorId: id, update, version: oldVersion }: EditorUpdate,
	) {
		const room = CLIENT_STATE.getState().active();
		const editor = assertNotNull(this.get(id, {}), "editor should exist");
		if (!room) return;

		this.updateAppEditorState(id, editor, current => {
			const curUpdates = this.editorUpdates.getOrInsert(id, {
				version: current.version,
				updates: [],
			});

			const cmUpdates = update.map(v => deserializeUpdate(v));
			let rebased = curUpdates.version == oldVersion
				? cmUpdates
				: rebaseUpdates(
					cmUpdates,
					curUpdates.updates.slice(-(curUpdates.version-oldVersion)),
				);
			const first = rebased[0];
			if (first == null) return {};

			// ignore updates from others while running. still do all this so CM doesn't try to resend (i hope)
			if (
				current.runState != null && first.clientID != room.clientId.toString()
			) {
				rebased = [...rebased, {
					clientID: `revert-${first.clientID}`,
					effects: [],
					changes: rebased.reduce(
						(a, b) => a.compose(b.changes),
						ChangeSet.empty(first.changes.length),
					).invert(editor.state.doc),
				}];
			}

			curUpdates.updates = curUpdates.updates.slice(-PAST_UPDATE_LIMIT);
			curUpdates.version += rebased.length;
			const result = {
				type: "editorUpdate" as const,
				version: curUpdates.version,
				update: rebased.map(x => serializeUpdate(x)),
				editorId: id,
			} satisfies EditorUpdate;
			curUpdates.updates.push(...rebased);

			editor.dispatch(receiveUpdates(editor.state, rebased));
			if (shouldSendUpdates(room)) {
				this.opt.sendRoom("sendRoom", result);
			}

			return { version: curUpdates.version };
		});
	}

	/** process pending updates from editor immediately. called when editor run starts too so content is synced */
	updateFromEditor() {
		if (this.throttledUpdateTimeout != null) {
			clearTimeout(this.throttledUpdateTimeout);
		}
		this.throttledUpdateTimeout = null;

		const updates = [...this.updatedEditors.values()].map(id =>
			[id, this.get(id, {})] as const
		).flatMap(([id, editor]) => {
			if (!editor) return [];
			const pending = sendableUpdates(editor.state);
			if (pending.length == 0) return [];
			const version = getSyncedVersion(editor.state);
			return {
				type: "editorUpdate" as const,
				version,
				update: pending.map(x => serializeUpdate(x)),
				editorId: id,
			} satisfies EditorUpdate;
		});

		this.updatedEditors.clear();
		this.update(updates);
	}

	private update(updates: readonly EditorUpdate[]) {
		const room = CLIENT_STATE.getState().active();
		if (!room) return;

		// we can always push updates to leader, if peer
		if (!isLeader(room)) {
			for (const update of updates) {
				this.opt.sendRoom("sendRoomUpdate", update);
			}
		}

		const newPending = isLeader(room) && updates.length > 0
			? [...updates, ...room.pendingEditorUpdates]
			: room.pendingEditorUpdates;

		if (newPending.length == 0) return;

		// if we dont have editors instantiated to handle update wait it out
		if (newPending.some(x => !this.editors.has(x.editorId))) {
			// careful not to trigger subscriber above repeatedly ig
			if (newPending != room.pendingEditorUpdates) {
				CLIENT_STATE.setState({
					room: { ...room, pendingEditorUpdates: newPending },
				});
			}

			// will be processed in get() once editor is registered, hopefully
			return;
		}

		CLIENT_STATE.setState({ room: { ...room, pendingEditorUpdates: [] } });

		if (isLeader(room)) {
			for (const update of newPending) {
				try {
					this.pushUpdate(update);
				} catch (err) {
					// these def shouldn't happen but we shouldn't break bc the length of an
					// update didn't match or something dumb
					console.error("CodeMirror update error (leader)", err);
					continue;
				}
			}
		} else {
			for (const update of newPending) {
				const editor = assertNotNull(
					this.get(update.editorId, {}),
					"editor should be registered",
				);

				editor.dispatch(
					receiveUpdates(
						editor.state,
						update.update.map(v => deserializeUpdate(v)),
					),
				);

				this.updateAppEditorState(
					update.editorId,
					editor,
					() => ({ version: update.version }),
				);
			}
		}
	}

	// only one at a time please!
	async runLsp(abort: AbortSignal) {
		console.log("starting LSP");
		let lsp: PyrightLspClient | null = null;
		try {
			if (!this.editors.values().some(x => x.edit.hasFocus)) {
				await new Promise<void>(res => {
					this.onEditorFocus = res;
				});
			}

			const pyright = await import("./pyright-lsp-client");
			if (abort.aborted) return;
			lsp = new pyright.PyrightLspClient();

			if (this.lsp != null) throw new Error("already started LSP");
			this.lsp = lsp;
			await lsp.start();

			const connected = new Set<string>();

			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
			while (!abort.aborted) {
				for (const [id, editor] of this.editors) {
					if (!connected.has(id)) {
						await lsp.connectEditor(id, editor);
						connected.add(id);
					}
				}

				await new Promise<void>(res => {
					if (abort.aborted) res();
					abort.onabort = () => {
						res();
					};
					this.onEditorAdded = res;
				});
			}
		} finally {
			console.log("stopping LSP");
			lsp?.[Symbol.dispose]();
			if (this.lsp == lsp) this.lsp = null;
		}
	}

	private scheduleUpdate() {
		if (this.throttledUpdateTimeout == null) {
			this.throttledUpdateTimeout = window.setTimeout(() => {
				this.updateFromEditor();
			}, THROTTLE_SEND);
		}
	}

	setMembers(id: string, members: readonly (readonly [number, RoomMember])[]) {
		const edit = assertNotNull(this.get(id, {}), "no editor");
		const room = CLIENT_STATE.getState().active();
		edit.dispatch({ effects: [SET_EDITOR_MEMBERS.of(new Map(members))] });

		// possibly broadcast current selection to new peers
		if (room && edit.hasFocus) {
			edit.dispatch({
				effects: [
					SET_EDITOR_SELECTION.of({
						id: room.clientId,
						selection: edit.state.selection.main,
					}),
				],
			});
		}
	}

	get(id: string, { initialContent, stubLines = 0, readonly = false }: {
		initialContent?: string;
		stubLines?: number;
		/** also uses initialcontent over shared content */
		readonly?: boolean;
	}): EditorView | null {
		const exists = this.editors.get(id);
		if (exists) {
			return exists.edit;
		}

		const room = CLIENT_STATE.getState().active();
		if (!room || room.id != this.opt.roomId) return null;

		const current = room.state.editors.get(id);
		if (initialContent == null) {
			throw new Error(`unknown editor ${id}`);
		}

		const isSharedEffect = (x: StateEffect<unknown>) =>
			x.is(SET_EDITOR_SELECTION) || x.is(SET_EDITOR_BREAKPOINT);

		/** just for analytics, doesn't really matter */
		let hasDocChanged = false;
		const extensions = [
			...EDITOR_EXTENSIONS,
			tooltips({ parent: this.tooltipParent }),
			keymap.of([{
				key: "Tab",
				run: view => acceptCompletion(view) || indentMore(view),
				shift: indentLess,
			}]),
			python(),
			collab({
				startVersion: current?.version ?? 0,
				clientID: room.clientId.toString(),
				sharedEffects: tr => {
					return tr.effects.filter(isSharedEffect);
				},
			}),
			// higher precedence than run state
			...readonly ? [EditorState.readOnly.of(true)] : [],
			EDITOR_CURSORS_FIELD,
			EDITOR_RUN_STATE_FIELD,
			EDITOR_BREAKPOINTS_FIELD.init(state =>
				new Set(
					current?.stopSettings.lines.values().map(x => state.doc.line(x).from),
				)
			),
			EditorView.focusChangeEffect.of((_state, focused) => {
				if (focused) {
					this.onEditorFocus();
				}

				this.opt.sendUpdate({
					type: "setActiveEditor",
					id: room.clientId,
					editorId: id,
					focused,
				});

				return null;
			}),
			EditorState.transactionExtender.of(tr => {
				if (tr.selection != null) {
					return {
						effects: SET_EDITOR_SELECTION.of({
							id: room.clientId,
							selection: tr.selection.main,
						}),
					};
				}
				return null;
			}),
			EditorView.updateListener.of(update => {
				if (
					!update.docChanged
					&& !update.transactions.some(x => x.effects.some(isSharedEffect))
				) return;
				if (
					!hasDocChanged && update.transactions.some(x =>
						x.docChanged && x.annotation(Transaction.userEvent) != null
					)
				) {
					hasDocChanged = true;
					trackEvent("level_start", { level_name: id });
				}
				this.updatedEditors.add(id);
				this.scheduleUpdate();
			}),
		];

		const stubEnd = stubLines == 0
			? 0
			: initialContent.split("\n").slice(0, stubLines).reduce(
				(a, b) => a+b.length+1,
				0,
			);
		if (stubEnd > 0) {
			// stub decorations
			extensions.push(
				EditorState.changeFilter.of(() => [0, stubEnd]),
				EditorState.transactionFilter.of(x => {
					if (x.selection != null) {
						const desc =
							ChangeSet.of({ from: 0, to: stubEnd }, x.newDoc.length).desc;
						const spec: TransactionSpec = x;
						return [{
							...spec,
							selection: x.selection.map(desc, 1).map(desc.invertedDesc, 1),
						}];
					}
					return x;
				}),
				EditorView.decorations.compute([], () =>
					RangeSet.of([
						Decoration.widget({
							block: true,
							widget: new class extends WidgetType {
								toDOM() {
									const span = document.createElement("span");
									span.innerText = "Inputs";
									const div = document.createElement("div");
									div.classList.add("cm-stub-widget");
									div.appendChild(span);
									return div;
								}
							}(),
						}).range(0, 0),
					])),
				EditorView.decorations.of(view =>
					RangeSet.of([
						...fill(stubLines, i => view.state.doc.line(i+1).from).map(x =>
							Decoration.line({ class: "cm-stub" }).range(x)
						),
					])
				),
			);
		}

		const edit = new EditorView({
			doc: (readonly ? null : current?.content) ?? initialContent,
			selection: { anchor: stubEnd },
			extensions,
		});

		this.updateAppEditorState(id, edit, () => ({}));

		const ret = { edit, stubEnd };
		this.editors.set(id, ret);
		this.onEditorAdded();
		this.defer(() => {
			edit.dom.remove();
		});

		// retry any updates that may have failed due to not having editor registered
		this.update([]);
		return edit;
	}
}

import {
	type AppEditorState,
	type CLIENT_TO_SERVER_MESSAGE,
	type EditorRunStateUpdate,
	type EditorUpdate,
	ROOM_MEMBER,
	ROOM_STATE,
	type RoomMember,
	type RoomMessage,
	type RoomState,
	type RoomUpdate,
	RPC,
	type Rpc,
	type RpcName,
	SERVER_TO_CLIENT_MESSAGE,
} from "@/shared/api";
import type { PuzzlePath } from "@/shared/constants";
import { delay } from "@/shared/util";
import { useEffect, useState } from "preact/hooks";
import { z } from "zod";
import { createStore, useStore } from "zustand";
import { persist, subscribeWithSelector } from "zustand/middleware";
import { useAction, useImmediateAction } from "./action";
import { trackEvent } from "./analytics";
import type { EditorRunners } from "./editor-runner";

export class ApiError extends Error {
	constructor(message: string) {
		super(`API error: ${message}`);
		this.name = "ApiError";
	}
}

const CLIENT_SAVED_STATE = z.object({
	member: ROOM_MEMBER.nullable(),
	room: ROOM_STATE.nullable(),
});

type InternalRoomUpdate = RoomUpdate | Readonly<
	{
		type: "editorStateUpdate";
		editorId: string;
		updater: (old: AppEditorState) => Partial<AppEditorState>;
	}
>;

type InternalState = Readonly<
	{
		saved: z.infer<typeof CLIENT_SAVED_STATE> | null;
		room: Readonly<
			({ type: "joining"; id: string; code: string; clientId: number } | {
				type: "active";
				id: string;
				code: string;
				clientId: number;
				state: RoomState;
				// updates sent by non-leader or editor runner
				pendingUpdates: readonly InternalRoomUpdate[];
			}) & {
				// updates received from leader
				pendingMessages: readonly RoomMessage[];
				pendingEditorUpdates: readonly EditorUpdate[];
				// stale after API opens new connection, recreate / rejoin
				connectionIndex: number;
			}
		> | null;

		error: ApiError | null;
		connected: boolean | null;
		connectionIndex: number;

		member: () => RoomMember | null;
		active: () => ActiveClientRoom | null;
	}
>;

export type ClientState = Omit<InternalState, "room" | "connectionIndex"> & {
	readonly room: Omit<
		InternalState["room"] & { type: "joining" },
		"pendingMessages" | "connectionIndex"
	> | Omit<
		InternalState["room"] & { type: "active" },
		"pendingMessages" | "pendingUpdates" | "connectionIndex"
	> | null;
};

export type ActiveClientRoom = ClientState["room"] & { type: "active" };

function toSaved(state: InternalState) {
	return state.room?.type == "active"
		? { member: state.member(), room: state.room.state }
		: state.saved ?? { member: null, room: null };
}

const INTERNAL_STATE = createStore(
	subscribeWithSelector(
		persist<InternalState, [], [], z.input<typeof CLIENT_SAVED_STATE>>(
			(_set, _get) => ({
				saved: null,
				savedMember: null,
				room: null,
				error: null,
				connected: null,
				connectionIndex: 0,
				member() {
					return this.room?.type == "active"
						? this.room.state.memberInfo.get(this.room.clientId) ?? null
						: null;
				},
				active() {
					const r = this.room;
					return r?.type == "active" ? r : null;
				},
			}),
			{
				name: "prisoner-puzzle-state",
				partialize(state) {
					return CLIENT_SAVED_STATE.encode(toSaved(state));
				},
				merge(persisted, current) {
					const saved = CLIENT_SAVED_STATE.decode(
						persisted as z.input<typeof CLIENT_SAVED_STATE>,
					);
					return { ...current, saved };
				},
			},
		),
	),
);

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const CLIENT_STATE_DECL_TYPE = createStore(
	subscribeWithSelector(() => null as unknown as ClientState),
);
export const CLIENT_STATE: typeof CLIENT_STATE_DECL_TYPE = INTERNAL_STATE;

type RpcResponseMessage =
	(z.infer<typeof SERVER_TO_CLIENT_MESSAGE> & { type: "rpcResponse" })[
		"response"
	];

class ApiClient implements ApiClient {
	private socket: WebSocket | null = null;
	private opening: Promise<WebSocket> | null = null;
	private nextId = 1;
	private pending = new Map<number, (response: RpcResponseMessage) => void>();

	constructor() {
		if (typeof window == "undefined") return;

		window.addEventListener("pagehide", () => {
			this.socket?.close(1000, "Page closed");
		});

		window.addEventListener("pageshow", () => {
			void this.open();
		});

		void this.openLoop();
	}

	private get url() {
		const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
		return `${protocol}//${window.location.host}/api`;
	}

	async call<K extends RpcName>(
		method: K,
		data: Rpc[K]["req"],
	): Promise<Rpc[K]["res"]> {
		if (import.meta.env.DEV) {
			console.log("sending", method, data);
		}
		const schema = RPC[method];
		const encodedReq = schema.req.encode(data as z.input<never>);
		const socket = await this.open();
		const response = await new Promise<RpcResponseMessage>(resolve => {
			const message = {
				id: this.nextId++,
				method,
				req: encodedReq,
			} satisfies z.infer<typeof CLIENT_TO_SERVER_MESSAGE>;
			this.pending.set(message.id, resolve);
			socket.send(JSON.stringify(message));
		});

		if (response.type == "error") {
			INTERNAL_STATE.setState(() => ({ error: new ApiError(response.error) }));
			throw new ApiError(response.error);
		}
		return schema.res.decode(response.data as z.output<never>) as Rpc[K]["res"];
	}

	private open() {
		if (this.socket?.readyState == WebSocket.OPEN) {
			return this.socket;
		}

		if (this.opening) return this.opening;

		console.log("connecting");
		const socket = new WebSocket(this.url);

		return this.opening = new Promise<WebSocket>((resolve, reject) => {
			this.socket?.close();
			this.socket = socket;

			socket.addEventListener("open", () => {
				if (this.socket == socket) {
					console.log("connected");
					INTERNAL_STATE.setState(old => ({
						connected: true,
						connectionIndex: old.connectionIndex+1,
					}));
				}
				resolve(socket);
			});

			socket.addEventListener("message", event => {
				this.handleMessage(event.data as string);
			});

			socket.addEventListener("close", () => {
				if (this.socket == socket) {
					INTERNAL_STATE.setState({ connected: false });
					this.socket = null;
					this.failPending("Connection closed");
				}
			});

			socket.addEventListener("error", () => {
				reject(new Error("WebSocket connection failed"));
				if (this.socket == socket) {
					this.socket = null;
					this.failPending("Connection failure");
				}
				socket.close();
			});
		}).catch(async (err: unknown) => {
			console.error("Connection error", err);
			INTERNAL_STATE.setState(() => ({
				connected: false,
				error: new ApiError("Failed to connect"),
			}));
			throw err;
		}).finally(() => {
			this.opening = null;
		});
	}

	private async openLoop() {
		while (true) {
			try {
				await this.open();
				await new Promise<void>(res => {
					const unsubscribe = INTERNAL_STATE.subscribe(x => {
						if (x.connected != true) {
							res();
							unsubscribe();
						}
					});
				});
			} catch {
				// ignore, its in state.error
			}
			await delay(1000);
		}
	}

	private handleMessage(raw: string) {
		const message = SERVER_TO_CLIENT_MESSAGE.decode(
			JSON.parse(raw) as z.input<typeof SERVER_TO_CLIENT_MESSAGE>,
		);

		if (import.meta.env.DEV) {
			console.log("received", message);
		}
		if (message.type === "rpcResponse") {
			const pending = this.pending.get(message.id);
			if (!pending) {
				return;
			}
			this.pending.delete(message.id);
			pending(message.response);
		} else if (message.type == "roomUpdate") {
			INTERNAL_STATE.setState(old =>
				old.room?.id == message.id && old.room.type == "active"
					? {
						room: {
							...old.room,
							pendingUpdates: [...old.room.pendingUpdates, message.message],
						},
					}
					: {}
			);
		} else {
			INTERNAL_STATE.setState(old =>
				old.room?.id == message.id
					? {
						room: {
							...old.room,
							pendingMessages: [...old.room.pendingMessages, message.message],
						},
					}
					: {}
			);
		}
	}

	private failPending(error: string) {
		console.error(error);
		this.pending.forEach(callback => {
			callback({ type: "error", error });
		});
		this.pending.clear();
	}
}

export const API_CLIENT = new ApiClient();

let clientRunners: Readonly<{ roomId: string; runners: EditorRunners }> | null =
	null;

INTERNAL_STATE.subscribe(x => x.active()?.id, roomId => {
	if (clientRunners?.roomId != roomId) {
		clientRunners?.runners[Symbol.dispose]();
		clientRunners = null;
	}
});

async function processRunUpdate(roomId: string, update: EditorRunStateUpdate) {
	const runnerModule = await import("./editor-runner");

	if (
		clientRunners == null && roomId == INTERNAL_STATE.getState().active()?.id
	) {
		// eslint-disable-next-line local/unused-disposable
		const runners = new runnerModule.EditorRunners((editorId, updater) => {
			INTERNAL_STATE.setState(old => {
				return old.room && old.room.type == "active" && old.room.id == roomId
					? {
						...old,
						room: {
							...old.room,
							pendingUpdates: [...old.room.pendingUpdates, {
								type: "editorStateUpdate",
								editorId,
								updater,
							}],
						},
					}
					: {};
			});
		});

		clientRunners = { roomId, runners };
	} else if (roomId != clientRunners?.roomId) {
		return;
	}

	clientRunners.runners.update(update);
}

function handleRoomUpdate(
	update: InternalRoomUpdate,
	state: InternalState & { room: InternalState["room"] & { type: "active" } },
): Partial<InternalState> | RoomMessage[] {
	const room = state.room.state;
	const r = (roomUpdate: Partial<RoomState>): RoomMessage[] => {
		return [{ type: "partialRoomUpdate", state: roomUpdate }];
	};
	const m = (
		id: number,
		updater: (x: RoomMember) => Partial<RoomMember>,
	): RoomMessage[] => {
		const members = new Map(room.memberInfo);
		const old = members.get(id);
		if (old == null) {
			return [];
		}
		const update = updater(old);
		return [{ type: "memberUpdate", id, member: update }];
	};
	if (update.type == "editorUpdate") {
		// codemirror will take care of sending these; it might need to rebase etc and
		// needs access to local editor :/
		return {
			room: {
				...state.room,
				pendingEditorUpdates: [...state.room.pendingEditorUpdates, update],
			},
		};
	} else if (update.type == "setShowSolution") {
		const old = state.room.state.editors.get(update.editorId);
		if (!old) return [];
		const skip = old.solved == "unsolved" && update.showSolution;
		if (skip) {
			trackEvent("level_end", { level_name: update.editorId, success: false });
		}
		return [{
			type: "editorStateUpdate",
			editorId: update.editorId,
			state: {
				...skip ? { solved: "skipped", doneAt: new Date() } : {},
				showSolution: update.showSolution,
			},
		}];
	} else if (update.type == "setMember") {
		return r({
			memberInfo: new Map(room.memberInfo).set(update.id, update.member),
		});
	} else if (update.type == "join") {
		// send fresh copy of room for new member
		const newRoom: RoomState = {
			...room,
			memberInfo: new Map(room.memberInfo).set(update.id, update.member),
		};
		return [{ type: "roomStateUpdate", state: newRoom }];
	} else if (update.type == "setFlag") {
		const flags = new Map(room.flags);
		if (update.value == null) flags.delete(update.flag);
		else flags.set(update.flag, update.value);
		return r({ flags });
	} else if (update.type == "editorStateUpdate") {
		const editorState = room.editors.get(update.editorId);
		if (!editorState) return [];
		return [{
			type: "editorStateUpdate",
			editorId: update.editorId,
			state: update.updater(editorState),
		}];
	} else if (update.type == "setActiveEditor") {
		return m(
			update.id,
			old =>
				old.activeEditor == update.editorId && !update.focused
					? { activeEditor: null }
					: update.focused
					? { activeEditor: update.editorId }
					: {},
		);
	} else if (update.type == "setPointer" || update.type == "setSelection") {
		return [{
			type: "memberPointersUpdate",
			id: update.id,
			pointers: update.type == "setPointer"
				? { pointer: update.pointer }
				: { selection: update.selection },
		}];
	} else if (update.type == "leave") {
		const members = new Map(room.memberInfo);
		members.delete(update.id);
		const memberPointers = new Map(room.memberPointers);
		memberPointers.delete(update.id);
		return r({ memberInfo: members, memberPointers });
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
	} else if (update.type == "runUpdate") {
		void processRunUpdate(state.room.id, update);
		return {};
	}

	return update satisfies never;
}

function handleRoomMessage(
	message: RoomMessage,
	state: InternalState & { room: NonNullable<InternalState["room"]> },
): Partial<InternalState> {
	if (state.room.type == "joining" && message.type == "roomStateUpdate") {
		return {
			room: {
				...state.room,
				type: "active",
				pendingUpdates: [],
				id: state.room.id,
				clientId: state.room.clientId,
				state: message.state,
			},
		};
	} else if (
		message.type == "roomStateUpdate" || message.type == "partialRoomUpdate"
	) {
		return state.room.type != "active"
			? {}
			: {
				room: {
					...state.room,
					state: { ...state.room.state, ...message.state },
				} satisfies InternalState["room"],
			};
	} else if (message.type == "editorStateUpdate") {
		if (state.room.type != "active") return {};
		const editors = new Map(state.room.state.editors);
		const old = editors.get(message.editorId);
		if (old) {
			editors.set(message.editorId, { ...old, ...message.state });
		}
		return {
			room: {
				...state.room,
				state: { ...state.room.state, editors },
			} satisfies InternalState["room"],
		};
	} else if (message.type == "memberUpdate") {
		if (state.room.type != "active") return {};
		const infos = new Map(state.room.state.memberInfo);
		const old = infos.get(message.id);
		if (old) {
			infos.set(message.id, { ...old, ...message.member });
		}
		return {
			room: {
				...state.room,
				state: { ...state.room.state, memberInfo: infos },
			} satisfies InternalState["room"],
		};
	} else if (message.type == "memberPointersUpdate") {
		if (state.room.type != "active") return {};
		const old = state.room.state.memberPointers.get(message.id);
		return {
			room: {
				...state.room,
				state: {
					...state.room.state,
					memberPointers: new Map(state.room.state.memberPointers).set(
						message.id,
						{
							...old ?? { pointer: null, selection: null },
							...message.pointers,
						},
					),
				},
			} satisfies InternalState["room"],
		};

		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
	} else if (message.type == "editorUpdate") {
		return state.room.type != "active"
			? {}
			: {
				room: {
					...state.room,
					pendingEditorUpdates: [...state.room.pendingEditorUpdates, message],
				},
			};
	}

	return message satisfies never;
}

export const isLeader = (x: ActiveClientRoom) =>
	x.clientId == Math.min(...x.state.memberInfo.keys());
export const shouldSendUpdates = (x: ActiveClientRoom | null) =>
	x != null && x.state.memberInfo.size > 1;

export async function joinRoom(
	puzzle: PuzzlePath,
	code: string,
	abort: AbortSignal,
) {
	const state = INTERNAL_STATE.getState();
	const member = state.room?.type == "active"
		? state.room.state.memberInfo.get(state.room.clientId)
		: null;
	const joined = await API_CLIENT.call("joinRoom", {
		puzzle,
		info: member ?? null,
		code,
	});
	if (!joined) return "not_found" as const;

	INTERNAL_STATE.setState({
		room: {
			...joined,
			code,
			pendingEditorUpdates: [],
			pendingMessages: [],
			connectionIndex: state.connectionIndex,
			type: "joining",
		},
	});

	try {
		while (!abort.aborted) {
			console.log("polling for join");
			const state = INTERNAL_STATE.getState();
			if (state.room?.type == "active") {
				console.log("joined");
				trackEvent("join_group", {});
				return "ok" as const;
			} else if (state.room?.type != "joining") {
				console.log("failed to join", state);
				break;
			}

			await Promise.race([waitForChange(abort), delay(5_000, abort)]);
		}

		throw new Error("Failed to join room");
	} catch (err) {
		// create another room, don't leave in joining state
		await createRoom(puzzle, null);
		throw err;
	}
}

export async function createRoom(
	puzzle: PuzzlePath,
	fromRoom: RoomState | "clear" | null,
) {
	const created = await API_CLIENT.call("createRoom", { puzzle });

	const state = INTERNAL_STATE.getState();
	const prevRoom = state.room?.type == "active"
		? state.room.state
		: state.saved?.room;
	const noMemberState: Omit<RoomState, "memberInfo" | "memberPointers"> =
		fromRoom != null && fromRoom != "clear"
			? { ...fromRoom, code: created.code }
			: fromRoom == "clear" || !prevRoom
			? {
				code: created.code,
				createdAt: new Date(),
				editors: new Map(),
				flags: new Map(),
			}
			: {
				...prevRoom,
				editors: new Map(
					[...prevRoom.editors.entries()].map((
						[k, v],
					) => [k, {
						...v,
						runState: null,
						leaderboardSubmission: v.leaderboardSubmission?.type == "submitting"
							? undefined
							: v.leaderboardSubmission,
					}]),
				),
			};

	INTERNAL_STATE.setState({
		room: {
			type: "active",
			id: created.id,
			code: created.code,
			clientId: created.clientId,
			pendingEditorUpdates: [],
			pendingUpdates: [],
			pendingMessages: [],
			connectionIndex: state.connectionIndex,
			state: {
				...noMemberState,
				memberInfo: new Map([[
					created.clientId,
					state.member() ?? state.saved?.member ?? created.member,
				]]),
				memberPointers: new Map(),
			},
		},
	});
}

async function controlRoomStep(puzzle: PuzzlePath) {
	const state = INTERNAL_STATE.getState();
	if (import.meta.env.DEV) {
		console.debug("state", state);
	}
	if (
		state.room == null || state.room.connectionIndex != state.connectionIndex
	) {
		console.log(
			"create room",
			state.room?.connectionIndex,
			state.connectionIndex,
		);
		return createRoom(puzzle, null);
	}

	const toSendMessages: RoomMessage[] = [];
	const updates = state.room.type == "active" ? state.room.pendingUpdates : [];
	const messages = state.room.pendingMessages;
	if (updates.length > 0 || messages.length > 0) {
		INTERNAL_STATE.setState({
			room: state.room.type == "active"
				? { ...state.room, pendingUpdates: [], pendingMessages: [] }
				: { ...state.room, pendingMessages: [] },
		});

		const id = state.room.id;
		// from other clients or the leader
		for (const message of messages) {
			INTERNAL_STATE.setState(old =>
				old.room?.id == id
					? handleRoomMessage(message, { ...old, room: old.room })
					: {}
			);
		}

		// leader updates
		for (const update of updates) {
			const old = INTERNAL_STATE.getState();
			if (old.room?.id != id || old.room.type != "active") break;

			const result = handleRoomUpdate(update, { ...old, room: old.room });
			// internal update
			if (!Array.isArray(result)) {
				INTERNAL_STATE.setState(result);
				continue;
			}

			// otherwise broadcast. apply here so next handleRoomUpdate has right state.
			for (const message of result) {
				toSendMessages.push(message);
				INTERNAL_STATE.setState(x =>
					x.room?.id == id
						? handleRoomMessage(message, { ...x, room: x.room })
						: {}
				);
			}
		}

		// don't send if it's just us and we've already reduced updates
		if (shouldSendUpdates(INTERNAL_STATE.getState().active())) {
			for (const toSend of toSendMessages) {
				await API_CLIENT.call("sendRoom", toSend);
			}
		}
	}
}

async function waitForChange(abort: AbortSignal): Promise<boolean> {
	let unsubscribe = () => {};
	try {
		return await new Promise<boolean>(res => {
			const cb = () => {
				res(false);
			};
			abort.addEventListener("abort", cb);
			const subscription = INTERNAL_STATE.subscribe(() => {
				res(true);
			});
			unsubscribe = () => {
				subscription();
				abort.removeEventListener("abort", cb);
			};
		});
	} finally {
		unsubscribe();
	}
}

async function controlRoomLoop(abort: AbortSignal, puzzle: PuzzlePath) {
	while (!abort.aborted) {
		const changePromise = waitForChange(abort);
		await controlRoomStep(puzzle);
		await delay(50);
		await changePromise;
	}

	const old = INTERNAL_STATE.getState();
	if (old.room?.type == "active") {
		INTERNAL_STATE.setState({ room: null, saved: toSaved(old) });
		await API_CLIENT.call("leaveRoom", {});
	}
}

export function useRoomController(puzzle: PuzzlePath) {
	const code = useStore(INTERNAL_STATE, x => x.room?.code);
	const hasRoom = useStore(INTERNAL_STATE, x => x.room != null);
	const [triedJoiningIndex, setTriedJoiningIndex] = useState(-1);
	const connectionIndex = useStore(INTERNAL_STATE, x => x.connectionIndex);

	const joinResult = useAction(async abort => {
		const initialCode = new URLSearchParams(window.location.search).get("code");
		try {
			if (initialCode != null) {
				return await joinRoom(puzzle, initialCode, abort);
			}
		} finally {
			setTriedJoiningIndex(connectionIndex);
		}
	});

	const triedJoining = triedJoiningIndex == connectionIndex;
	useEffect(() => {
		if (!triedJoining && hasRoom && !joinResult.loading) {
			joinResult.start();
		}
	}, [hasRoom, joinResult, triedJoining]);

	useEffect(() => {
		const url = new URL(window.location.href);
		if (code != null && url.searchParams.get("code") != code && triedJoining) {
			url.searchParams.set("code", code);
			window.history.replaceState(null, "", url.href);
		}
	}, [code, triedJoining]);

	const controlState = useImmediateAction(async (abort: AbortSignal) => {
		await controlRoomLoop(abort, puzzle);
	}, [puzzle]);

	return { controlState, joinResult };
}

export function useRoomUpdater(
	{ noThrottle = false, queue }: { noThrottle?: boolean; queue?: boolean } = {},
) {
	return useAction(
		async (update: RoomUpdate | ((room: ActiveClientRoom) => RoomUpdate)) => {
			const state = INTERNAL_STATE.getState();
			if (!state.room || state.room.type != "active") {
				throw new ApiError("Not in a room");
			}
			const resolved = typeof update == "function"
				? update(state.room)
				: update;
			if (isLeader(state.room)) {
				INTERNAL_STATE.setState({
					room: {
						...state.room,
						pendingUpdates: [...state.room.pendingUpdates, resolved],
					},
				});
			} else {
				await API_CLIENT.call("sendRoomUpdate", resolved);
			}
			return true;
		},
		{ throttleMs: noThrottle ? undefined : 100, queue },
	);
}

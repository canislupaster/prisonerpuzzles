import { z } from "zod";
import { PUZZLES } from "./constants";
import {
	PUZZLE_HANDLER_NAMES,
	type PuzzleHandlerName,
	PYTHON_INFO,
	PYTHON_VALUE,
	STOP_SETTINGS,
} from "./puzzle-types";
import { DATETIME, zodMap } from "./util";

export const MEMBER_POINTER_POSITION = z.object({
	// root index of element with pointers class of all elements with that class
	root: z.int(),
	// weight based on distance to exact target position. if target is a rectangle,
	// then should smoothly transition across edge
	weight: z.number(),
	// path from root to target element, going through inline DOM nodes
	// (text/p/b/a/i/other non block elements) and stopping at a leaf (text or
	// block) element.
	path: z.int().array().readonly(),
}).and(z.discriminatedUnion("type", [
	z.object({
		type: z.literal("inline"),
		// offset in the target, if text or editor (has editor class, get position with
		// editor context and data-editor-id).
		offset: z.int(),
		// pixel coord offset
		coords: z.tuple([z.number(), z.number()]),
	}),
	z.object({
		type: z.literal("block"),
		// fractional coordinates within the block (e.g. a div).
		coords: z.tuple([z.number(), z.number()]),
	}),
])).readonly();

export type MemberPointerPosition = z.infer<typeof MEMBER_POINTER_POSITION>;

const MEMBER_SELECTION = z.object({
	root: z.int(),
	fromOffset: z.int().nullable(),
	toOffset: z.int().nullable(),
	fromPath: z.int().array().readonly(),
	toPath: z.int().array().readonly(),
}).readonly().nullable();

export type MemberSelection = z.infer<typeof MEMBER_SELECTION>;

export const MEMBER_POINTER = MEMBER_POINTER_POSITION.array().readonly()
	.nullable();

export type MemberPointer = z.infer<typeof MEMBER_POINTER>;

export const MAX_ROOM_NAME_LENGTH = 20;
export const ROOM_NAME_PATTERN =
	/^[A-Za-z0-9][A-Za-z0-9 _\-]{1,19}(?![\s\S])$/v;
export const ROOM_NAME = z.string().regex(ROOM_NAME_PATTERN);

/** state of a room member, excluding some codemirror editor local stuff */
export const ROOM_MEMBER = z.object({
	name: ROOM_NAME,
	color: z.string(),
	emoji: z.string(),
	activeEditor: z.string().nullable(),
}).readonly();

export type RoomMember = z.infer<typeof ROOM_MEMBER>;

/** a member's frequently updated pointer/selection */
export const ROOM_MEMBER_POINTERS = z.object({
	pointer: MEMBER_POINTER,
	selection: MEMBER_SELECTION,
});

export type RoomMemberPointers = z.infer<typeof ROOM_MEMBER_POINTERS>;

export const EDITOR_RUN_STATE = z.object({
	code: z.string(),
	console: z.discriminatedUnion("type", [
		z.object({ type: z.literal("user"), text: z.string() }),
		z.object({ type: z.literal("pythonPrint"), text: z.string() }),
		z.object({ type: z.literal("pythonValue"), value: PYTHON_VALUE }),
	]).readonly().array().readonly(),
	// if clicked stop and not stopped yet
	stopping: z.boolean(),
	started: DATETIME,
	stopped: z.object({
		reason: z.literal(["breakpoint", "stop", "exception", "done"]),
		when: DATETIME,
		activeFrame: z.int(),
		info: PYTHON_INFO.optional(),
	}).readonly().nullable(),
	state: z.unknown().nullable(),
	// only for important errors (not normal exceptions)
	error: z.string().nullable(),
	progress: z.number().optional(),
	errorSeed: z.int().nullable(),
	result: z.unknown().nullable(),
	lineStats: zodMap(z.int(), z.int()).readonly().nullable(),
}).readonly();

export type EditorRunState = z.infer<typeof EDITOR_RUN_STATE>;

export const EDITOR_STATE = z.object({
	content: z.string(),
	version: z.int(),
	solved: z.literal(["unsolved", "skipped", "solved"]),
	showSolution: z.boolean(),
	doneAt: DATETIME.nullable(),
	stopSettings: STOP_SETTINGS,
	// result get saved once run stops
	lastResult: z.unknown().nullable(),
	runState: EDITOR_RUN_STATE.nullable(),
	leaderboardSubmission: z.discriminatedUnion("type", [
		z.object({ type: z.literal("ok") }),
		z.object({ type: z.literal("deleted") }),
		z.object({ type: z.literal("submitting") }),
		z.object({ type: z.literal("error"), error: z.string() }),
	]).and(
		z.object({
			data: z.object({ id: z.int(), token: z.string(), name: z.string() })
				.readonly().nullable(),
		}),
	).readonly().optional(),
	seed: z.int().nullable(),
}).readonly();

export const DEFAULT_EDITOR_STATE: Omit<AppEditorState, "content"> = {
	version: 0,
	solved: "unsolved",
	runState: null,
	doneAt: null,
	lastResult: null,
	stopSettings: {
		lines: new Set(),
		allExceptions: false,
		unhandledExceptions: true,
		slow: false,
	},
	seed: null,
	showSolution: false,
};

export type AppEditorState = z.infer<typeof EDITOR_STATE>;

export const ROOM_STATE = z.object({
	code: z.string(),
	memberInfo: zodMap(z.int(), ROOM_MEMBER).readonly(),
	memberPointers: zodMap(z.int(), ROOM_MEMBER_POINTERS).readonly(),
	editors: zodMap(z.string(), EDITOR_STATE).readonly(),
	flags: zodMap(z.string(), z.unknown()).readonly(),
	createdAt: DATETIME,
}).readonly();

const EDITOR_UPDATE = z.object({
	type: z.literal("editorUpdate"),
	editorId: z.string(),
	version: z.int(),
	update: z.unknown().array().readonly(),
}).readonly();

export const LEADERBOARDS = [
	"switch-uniform-random",
] as const satisfies PuzzleHandlerName[];

export type LeaderboardName = (typeof LEADERBOARDS)[number];

export const EDITOR_RUN_STATE_UPDATE = z.object({
	type: z.literal("runUpdate"),
	editorId: z.string(),
	update: z.discriminatedUnion("type", [
		z.object({
			type: z.literal("start"),
			puzzle: z.enum(PUZZLE_HANDLER_NAMES),
			defaultSeed: z.int(),
		}).readonly(),
		z.object({ type: z.literal(["pause", "step", "continue"]) }).readonly(),
		z.object({ type: z.literal("stop") }).readonly(),
		z.object({ type: z.literal("eval"), expression: z.string() }).readonly(),
		z.object({ type: z.literal("setSeed"), seed: z.int() }).readonly(),
		z.object({
			type: z.literal("updateLeaderboardName"),
			leaderboard: z.enum(LEADERBOARDS),
			name: ROOM_NAME,
		}),
		z.object({
			type: z.literal("submitToLeaderboard"),
			leaderboard: z.enum(LEADERBOARDS),
			name: ROOM_NAME,
		}),
		z.object({
			type: z.literal("deleteLeaderboardRow"),
			leaderboard: z.enum(LEADERBOARDS),
		}),
		z.object({ type: z.literal("setSlow"), slow: z.boolean() }).readonly(),
		z.object({ type: z.literal("setActiveFrame"), index: z.int() }).readonly(),
	]),
});

export type EditorRunStateUpdate = z.infer<typeof EDITOR_RUN_STATE_UPDATE>;

export const EDITOR_STATE_UPDATE = z.object({
	type: z.literal("editorStateUpdate"),
	editorId: z.string(),
	state: EDITOR_STATE.unwrap().partial().readonly(),
});

export const ROOM_MESSAGE = z.discriminatedUnion("type", [
	EDITOR_UPDATE,
	EDITOR_STATE_UPDATE,
	z.object({
		type: z.literal("partialRoomUpdate"),
		state: ROOM_STATE.unwrap().partial().readonly(),
	}),
	z.object({ type: z.literal("roomStateUpdate"), state: ROOM_STATE }),
	z.object({
		type: z.literal("memberUpdate"),
		id: z.int(),
		member: ROOM_MEMBER.unwrap().partial().readonly(),
	}),
	z.object({
		type: z.literal("memberPointersUpdate"),
		id: z.int(),
		pointers: ROOM_MEMBER_POINTERS.partial().readonly(),
	}),
]).readonly();

export const ROOM_UPDATE = z.discriminatedUnion("type", [
	EDITOR_UPDATE,
	EDITOR_RUN_STATE_UPDATE,
	z.object({
		/** will skip if unsolved */
		type: z.literal("setShowSolution"),
		editorId: z.string(),
		showSolution: z.boolean(),
	}),
	z.object({ type: z.literal("setMember"), id: z.int(), member: ROOM_MEMBER }),
	z.object({ type: z.literal("join"), id: z.int(), member: ROOM_MEMBER }),
	z.object({ type: z.literal("leave"), id: z.int() }),
	z.object({
		type: z.literal("setFlag"),
		flag: z.string(),
		/** (en/de)coded in flags.tsx */
		value: z.unknown(),
	}),
	z.object({
		type: z.literal("setActiveEditor"),
		id: z.int(),
		editorId: z.string(),
		focused: z.boolean(),
	}),
	z.object({
		type: z.literal("setPointer"),
		id: z.int(),
		pointer: MEMBER_POINTER,
	}),
	z.object({
		type: z.literal("setSelection"),
		id: z.int(),
		selection: MEMBER_SELECTION,
	}),
]).readonly();

export type EditorUpdate = z.infer<typeof EDITOR_UPDATE>;
export type RoomMessage = z.infer<typeof ROOM_MESSAGE>;
export type RoomUpdate = z.infer<typeof ROOM_UPDATE>;
export type RoomState = z.infer<typeof ROOM_STATE>;

export const LEADERBOARD_DATA = z.object({
	rows: z.object({
		name: z.string(),
		id: z.int(),
		score: z.int(),
		result: z.unknown(),
		created: DATETIME,
	}).readonly().array().readonly(),
	total: z.int(),
}).readonly();

export type LeaderboardRow = (z.infer<typeof LEADERBOARD_DATA>)["rows"][number];

const EMPTY = z.object({});
const OK = z.object({ ok: z.literal(true) });

export const RPC = {
	sendRoom: { req: ROOM_MESSAGE, res: OK },
	sendRoomUpdate: { req: ROOM_UPDATE, res: OK },
	joinRoom: {
		req: z.object({
			code: z.string(),
			puzzle: z.enum(PUZZLES.map(v => v.path)),
			info: ROOM_MEMBER.nullable(),
		}),
		res: z.object({ id: z.string(), clientId: z.int() }).nullable(),
	},
	createRoom: {
		req: z.object({ puzzle: z.enum(PUZZLES.map(v => v.path)) }),
		res: z.object({
			id: z.string(),
			code: z.string(),
			clientId: z.int(),
			/** a randomly generated room member to keep generation server side, not
			 * associated with created room */
			member: ROOM_MEMBER,
		}),
	},
	leaveRoom: { req: EMPTY, res: OK },
	getLeaderboard: {
		req: z.object({ leaderboard: z.enum(LEADERBOARDS) }),
		res: LEADERBOARD_DATA,
	},
	updateLeaderboardRow: {
		req: z.object({
			id: z.int(),
			token: z.string(),
			name: ROOM_NAME,
			deleteRow: z.boolean(),
		}),
		res: OK,
	},
	getName: { req: z.string(), res: z.string().nullable() },
	submit: {
		req: z.object({
			leaderboard: z.enum(LEADERBOARDS),
			name: ROOM_NAME,
			code: z.string().max(10_000),
		}),
		res: z.object({ id: z.int(), token: z.string() }),
	},
} as const;

export type RpcName = keyof typeof RPC;

export type Rpc = {
	[Rpc in RpcName]: {
		req: z.output<(typeof RPC)[Rpc]["req"]>;
		res: z.output<(typeof RPC)[Rpc]["res"]>;
	};
};

export const CLIENT_TO_SERVER_MESSAGE = z.object({
	id: z.int(),
	method: z.enum(Object.keys(RPC) as RpcName[]),
	req: z.unknown(),
});

export const SERVER_TO_CLIENT_MESSAGE = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("rpcResponse"),
		id: z.int(),
		response: z.discriminatedUnion("type", [
			z.object({ data: z.unknown(), type: z.literal("ok") }).readonly(),
			z.object({ error: z.string(), type: z.literal("error") }).readonly(),
		]),
	}).readonly(),
	z.object({
		type: z.literal("roomUpdate"),
		id: z.string(),
		message: ROOM_UPDATE,
	}).readonly(),
	z.object({
		type: z.literal("roomNotification"),
		id: z.string(),
		message: ROOM_MESSAGE,
	}).readonly(),
]);

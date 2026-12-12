import {
	CLIENT_TO_SERVER_MESSAGE,
	MAX_ROOM_NAME_LENGTH,
	type RoomMember,
	RPC,
	type Rpc,
	type RpcName,
	SERVER_TO_CLIENT_MESSAGE,
} from "@/shared/api";
import {
	AppError,
	assertNotNull,
	pickRandom,
	sentenceCase,
} from "@/shared/util";
import * as words from "@/shared/words.json";
import type { Context } from "hono";
import type { WSContext } from "hono/ws";
import { readFile } from "node:fs/promises";
import z from "zod";
import type { ServerEnv } from "./config";
import type { Database } from "./db";
import type { Leaderboard } from "./leaderboard";

type RouteDependencies = Readonly<
	{ db: Database; env: ServerEnv; leaderboard: Leaderboard }
>;

type RouteHandlers = {
	[Route in RpcName]: (
		arguments_: { ws: WSContext; req: Rpc[Route]["req"]; ctx: Context },
	) => Promise<Rpc[Route]["res"]>;
};

type ServerRoom = {
	id: string;
	code: string;
	members: { id: number; ws: WSContext }[];
};

function send(ws: WSContext, data: z.infer<typeof SERVER_TO_CLIENT_MESSAGE>) {
	ws.send(JSON.stringify(SERVER_TO_CLIENT_MESSAGE.encode(data)));
}

function createRoomMember(): RoomMember {
	return {
		name: sentenceCase(
			`${pickRandom(words.predicates)} ${pickRandom(words.objects)}`.slice(
				0,
				MAX_ROOM_NAME_LENGTH,
			),
		),
		color: pickRandom(["#dc6b67", "#db994d", "#62a47e", "#609ac2", "#937dc2"]),
		emoji: pickRandom(["🦊", "🐸", "🐙", "🐢", "🦉", "🐧", "🦋"]),
		activeEditor: null,
	};
}

export class Routes {
	private readonly wsRoom: WeakMap<WSContext, ServerRoom> = new Map();
	private readonly roomsByCode: Map<string, ServerRoom> = new Map();

	private readonly routes: RouteHandlers = {
		leaveRoom: async ({ ws }) => {
			if (!this.leaveRoom(ws)) throw new AppError("Not in a room");
			return { ok: true };
		},
		createRoom: async ({ ws }) => {
			this.leaveRoom(ws);
			const roomCode = `${pickRandom(words.predicates)}-${
				pickRandom(words.predicates)
			}-${pickRandom(words.objects)}`.toLowerCase();
			const room = {
				members: [{ id: 0, ws }],
				id: crypto.randomUUID(),
				code: roomCode,
			};
			this.roomsByCode.set(roomCode, room);
			this.wsRoom.set(ws, room);
			return {
				id: room.id,
				clientId: 0,
				code: roomCode,
				member: createRoomMember(),
			};
		},
		joinRoom: async ({ ws, req }) => {
			const room = this.roomsByCode.get(req.code);
			if (room == null || this.wsRoom.get(ws) == room) return null;
			this.leaveRoom(ws);
			const id = (room.members.at(-1)?.id ?? -1)+1;
			send(assertNotNull(room.members[0], "empty room").ws, {
				type: "roomUpdate",
				id: room.id,
				message: { type: "join", id, member: req.info ?? createRoomMember() },
			});
			room.members.push({ id, ws });
			this.wsRoom.set(ws, room);
			return { clientId: id, id: room.id };
		},
		sendRoom: async ({ ws, req }) => {
			const room = this.wsRoom.get(ws);
			if (!room) throw new AppError("Not in a room");
			room.members.forEach(x => {
				if (x.ws != ws) {
					send(x.ws, { type: "roomNotification", message: req, id: room.id });
				}
			});
			return { ok: true };
		},
		sendRoomUpdate: async ({ ws, req }) => {
			const room = this.wsRoom.get(ws);
			if (!room) throw new AppError("Not in a room");
			send(assertNotNull(room.members[0], "empty room").ws, {
				type: "roomUpdate",
				id: room.id,
				message: req,
			});
			return { ok: true };
		},
		getLeaderboard: ({ req }) => {
			return this.dependencies.leaderboard.get(req);
		},
		submit: x => this.dependencies.leaderboard.submit(x),
		updateLeaderboardRow: async ({ req }) => {
			await this.dependencies.leaderboard.updateRow(req);
			return { ok: true };
		},
		getName: async ({ req }) => {
			if (this.dependencies.env.TOKEN_NAME_FILE == null) return null;
			const contents = new Map(
				(await readFile(this.dependencies.env.TOKEN_NAME_FILE, "utf-8")).trim()
					.split("\n").map(x => x.split("|") as [string, string]),
			);
			return contents.get(req) ?? null;
		},
	};

	constructor(private readonly dependencies: RouteDependencies) {
	}

	private leaveRoom(ws: WSContext) {
		const room = this.wsRoom.get(ws);
		if (!room) return false;

		const member = assertNotNull(
			room.members.find(x => x.ws == ws),
			"Expected matching member",
		);
		room.members = room.members.filter(x => x.ws != ws);
		this.wsRoom.delete(ws);

		if (!room.members[0] && this.roomsByCode.get(room.code) == room) {
			this.roomsByCode.delete(room.code);
		} else if (room.members[0]) {
			send(room.members[0].ws, {
				type: "roomUpdate",
				id: room.id,
				message: { type: "leave", id: member.id },
			});
		}

		return true;
	}

	close(ws: WSContext) {
		this.leaveRoom(ws);
	}

	ping(ws: WSContext) {
		this.leaveRoom(ws);
	}

	async dispatch(ws: WSContext, ctx: Context, data: unknown) {
		if (typeof data != "string") {
			throw new AppError("Expected data as JSON-encoded string.");
		}
		const parsed = CLIENT_TO_SERVER_MESSAGE.safeParse(JSON.parse(data));
		if (parsed.data == null) {
			throw new AppError(
				`Invalid RPC message: ${z.prettifyError(parsed.error)}`,
			);
		}
		const input = parsed.data;
		try {
			const parsedReq = RPC[input.method].req.safeDecode(
				input.req as z.input<never>,
			);
			if (parsedReq.error) {
				throw new AppError(
					`Invalid RPC request for method ${input.method}: ${
						z.prettifyError(parsedReq.error)
					}`,
				);
			}
			const output = await this.routes[input.method]({
				ws,
				ctx,
				req: parsedReq.data as never,
			});
			send(ws, {
				type: "rpcResponse",
				id: input.id,
				response: { type: "ok", data: output },
			});
		} catch (error) {
			console.error(error);
			send(ws, {
				type: "rpcResponse",
				id: input.id,
				response: {
					type: "error",
					error: error instanceof AppError ? error.message : "Internal error",
				},
			});
		}
	}
}

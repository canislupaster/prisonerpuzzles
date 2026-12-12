import { SERVER_TO_CLIENT_MESSAGE } from "@/shared/api";
import { expect } from "@playwright/test";
import { test } from "./helpers";
import { connectRpc } from "./rpc.helpers";

async function openSocket(root: string) {
	const socket = new WebSocket(`${root.replace(/^http/, "ws")}/api`);
	await new Promise<void>((resolve, reject) => {
		socket.onopen = () => {
			resolve();
		};
		socket.onerror = () => {
			reject(new Error("Socket did not open"));
		};
	});
	return socket;
}

async function request(socket: WebSocket, input: unknown) {
	const response = new Promise<MessageEvent>((resolve, reject) => {
		socket.onmessage = resolve;
		socket.onclose = () => {
			reject(new Error("Socket closed before responding"));
		};
	});
	socket.send(JSON.stringify(input));
	return SERVER_TO_CLIENT_MESSAGE.parse(
		JSON.parse((await response).data as string) as unknown,
	);
}

for (
	const [name, data] of [["invalid JSON", "{invalid"], [
		"unknown method",
		JSON.stringify({ id: 1, method: "missing", req: {} }),
	], ["binary", new Uint8Array([1, 2])]] as const
) {
	test(`malformed RPC closes its socket and allows a fresh connection: ${name}`, async ({ server }) => {
		const socket = await openSocket(server.backendRoot);
		try {
			const closed = new Promise<CloseEvent>(resolve => {
				socket.onclose = resolve;
			});
			socket.send(data);
			await expect.poll(() => socket.readyState).toBe(WebSocket.CLOSED);
			expect((await closed).wasClean).toBe(true);
			using rpc = await connectRpc(server.backendRoot);
			expect(await rpc.call("createRoom", { puzzle: "switch" })).toMatchObject({
				clientId: 0,
			});
		} finally {
			socket.close();
		}
	});
}

test("invalid route requests and room calls before joining return errors without breaking the socket", async ({ server }) => {
	const socket = await openSocket(server.backendRoot);
	try {
		let id = 0;
		for (
			const [method, req, error] of [
				["createRoom", { puzzle: "missing" }, "Invalid RPC request"],
				["getLeaderboard", { leaderboard: "missing" }, "Invalid RPC request"],
				["sendRoomUpdate", { type: "leave", id: 0 }, "Not in a room"],
				[
					"sendRoom",
					{ type: "memberUpdate", id: 0, member: { name: "AB" } },
					"Not in a room",
				],
				["sendRoom", { type: "roomStateUpdate" }, "Invalid RPC request"],
				["leaveRoom", {}, "Not in a room"],
				...["", "A", "a".repeat(21), " leading", "bad!", "ab\n"].flatMap(
					name => [
						[
							"submit",
							{ leaderboard: "switch-uniform-random", name, code: "" },
							"Invalid RPC request",
						] as const,
						["updateLeaderboardRow", {
							id: 1,
							token: "invalid",
							name,
							deleteRow: false,
						}, "Invalid RPC request"] as const,
					]
				),
			] as const
		) {
			expect(await request(socket, { id: ++id, method, req })).toMatchObject({
				type: "rpcResponse",
				id,
				response: { type: "error", error: expect.stringContaining(error) },
			});
		}
		expect(
			await request(socket, {
				id: ++id,
				method: "getLeaderboard",
				req: { leaderboard: "switch-uniform-random" },
			}),
		).toMatchObject({
			type: "rpcResponse",
			id,
			response: { type: "ok", data: { rows: [], total: 0 } },
		});
		expect(
			await request(socket, {
				id: ++id,
				method: "createRoom",
				req: { puzzle: "switch" },
			}),
		).toMatchObject({ type: "rpcResponse", id, response: { type: "ok" } });
	} finally {
		socket.close();
	}
});

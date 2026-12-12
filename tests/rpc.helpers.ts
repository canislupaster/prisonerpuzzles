import {
	RPC,
	type Rpc,
	type RpcName,
	SERVER_TO_CLIENT_MESSAGE,
} from "@/shared/api";

export async function connectRpc(root: string) {
	const socket = new WebSocket(`${root.replace(/^http/, "ws")}/api`);
	await new Promise<void>((resolve, reject) => {
		socket.onopen = () => resolve();
		socket.onerror = () => reject(new Error("RPC socket failed to open"));
	});
	let nextId = 0;
	const pending = new Map<
		number,
		{ resolve: (value: unknown) => void; reject: (error: Error) => void }
	>();
	socket.onmessage = event => {
		const message = SERVER_TO_CLIENT_MESSAGE.decode(
			JSON.parse(event.data as string),
		);
		if (message.type != "rpcResponse") return;
		const request = pending.get(message.id);
		pending.delete(message.id);
		if (message.response.type == "error") {
			request?.reject(new Error(message.response.error));
		} else request?.resolve(message.response.data);
	};
	socket.onclose = () => {
		for (const request of pending.values()) {
			request.reject(new Error("RPC socket closed"));
		}
		pending.clear();
	};
	return {
		async call<K extends RpcName>(
			method: K,
			req: Rpc[K]["req"],
		): Promise<Rpc[K]["res"]> {
			const id = nextId++;
			const result = new Promise<unknown>((resolve, reject) =>
				pending.set(id, { resolve, reject })
			);
			socket.send(
				JSON.stringify({
					id,
					method,
					req: RPC[method].req.encode(req as never),
				}),
			);
			return RPC[method].res.parse(await result) as Rpc[K]["res"];
		},
		[Symbol.dispose]() {
			socket.close();
		},
	};
}

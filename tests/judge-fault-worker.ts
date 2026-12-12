import { parentPort } from "node:worker_threads";

parentPort!.on("message", (mode: string) => {
	if (mode == "crash") throw new Error("Injected judge crash");
});

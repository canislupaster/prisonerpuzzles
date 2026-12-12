import { App } from "./app";
import { parseServerEnv } from "./config";

const APP = new App(parseServerEnv(process.env));
const ADDRESS = await APP.start();

console.log(`Listening on ${ADDRESS.address}:${ADDRESS.port}`);
async function shutdown() {
	console.log("Stopping server…");
	await APP.stop();
	console.log("Stopped");
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

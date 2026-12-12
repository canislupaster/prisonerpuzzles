import { runPuzzleWorker } from "@/shared/puzzles";
import { assertNotNull } from "@/shared/util";
import { parentPort } from "node:worker_threads";

// used for pocketpy returns
Object.assign(globalThis, { self: {} });

await runPuzzleWorker(assertNotNull(parentPort, "parentport is null"));

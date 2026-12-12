import { parseServerEnv } from "@/server/src/config";
import { Database } from "@/server/src/db";
import { Leaderboard } from "@/server/src/leaderboard";
import { PocketPy, throwIfPythonError } from "@/shared/pocketpy";
import { PUZZLE_HANDLER_INFOS, Stats } from "@/shared/puzzle-types";
import { makeAdversaryPuzzle, makeSimplePuzzle } from "@/shared/switch";
import { Context } from "hono";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import {
	ADVERSARY,
	BASIC,
	COUNTDOWN_CHEAT,
	RANDOM,
	TRISTATE,
	UNIFORM,
	UNKNOWN_START,
} from "./strategies";
import { STRATEGY_MUTATIONS } from "./strategy-mutations";

const SCENARIO = process.argv[2]!;
const ENV = parseServerEnv({
	DEV: "1",
	DATABASE_PATH: process.argv[3]!,
	SECRET_SEED: "e2e-real-judge-seed",
});
const DB = new Database(ENV);
using judge = new Leaderboard(ENV, DB);

async function submit(code: string, ip: string) {
	return judge.submit({
		ctx: new Context(
			new Request("http://localhost/api", {
				headers: { "x-forwarded-for": ip },
			}),
		),
		req: { leaderboard: "switch-uniform-random", name: "Test Player", code },
	});
}

async function rows() {
	return DB.db.selectFrom("leaderboard").selectAll().execute();
}

async function runAdversary(code: string) {
	Object.assign(globalThis, { self: {} });
	using py = await PocketPy.create({
		messageQueue: null,
		stopSettings: null,
		getState: () => null,
		lineStats: null,
		executionLimit: PUZZLE_HANDLER_INFOS["switch-adversarial"].limit,
		raiseOnExecutionLimit: false,
	});
	await makeAdversaryPuzzle("switch-adversarial")({
		py,
		code,
		seed: 12345,
		result: null,
		state: null,
		setProgress: () => {},
	});
}

try {
	await DB.migrate();
	if (SCENARIO.startsWith("mutation-")) {
		const mutation = STRATEGY_MUTATIONS.find(x =>
			`mutation-${x.name}` == SCENARIO
		);
		const controls = {
			"mutation-valid-off": { puzzle: "switch-starts-off", code: BASIC },
			"mutation-valid-random": {
				puzzle: "switch-starts-random",
				code: UNKNOWN_START,
			},
			"mutation-valid-uniform": {
				puzzle: "switch-uniform-small",
				code: UNIFORM,
			},
			"mutation-valid-tristate": {
				puzzle: "switch-uniform-tristate",
				code: TRISTATE,
			},
		} as const;
		const strategy = mutation ?? controls[SCENARIO as keyof typeof controls];
		assert.ok(strategy, `Unknown scenario: ${SCENARIO}`);
		Object.assign(globalThis, { self: {} });
		using py = await PocketPy.create({
			messageQueue: null,
			stopSettings: null,
			getState: () => null,
			lineStats: null,
			executionLimit: PUZZLE_HANDLER_INFOS[strategy.puzzle].limit,
			raiseOnExecutionLimit: false,
		});
		if (mutation) {
			const vms = new Map<number, ReturnType<PocketPy["createVm"]>>();
			try {
				let state: boolean | number = mutation.state;
				const visited = new Set<number>();
				let signalled = false;
				for (const id of mutation.visits) {
					let vm = vms.get(id);
					if (!vm) {
						vm = py.createVm();
						vms.set(id, vm);
						vm.setGlobal("n", mutation.n);
						if (!mutation.puzzle.startsWith("switch-uniform")) {
							vm.setGlobal("id", id);
						}
						vm.setGlobal("state", null);
						throwIfPythonError(vm.run(mutation.code, "exec"));
					}
					vm.setGlobal("state", state);
					const stop = throwIfPythonError(vm.call("enter"));
					state = vm.getGlobal("state").value as boolean | number;
					visited.add(id);
					if (stop === true) {
						assert.ok(
							visited.size < mutation.n,
							"Counterexample must omit a prisoner",
						);
						signalled = true;
						break;
					}
				}
				assert.ok(
					signalled,
					`${mutation.name} must signal on its counterexample`,
				);
			} finally {
				for (const vm of vms.values()) vm[Symbol.dispose]();
			}
		}
		const accepted: number[] = [];
		for (const seed of [0, 69, 12345]) {
			const run = makeSimplePuzzle(strategy.puzzle)({
				py,
				code: strategy.code,
				seed,
				result: null,
				state: null,
				setProgress: () => {},
			});
			if (mutation) {
				try {
					await run;
					accepted.push(seed);
				} catch (err) {
					assert.match(
						err instanceof Error ? err.message : `${err}`,
						/not been visited/,
					);
				}
			} else {
				await run;
			}
		}
		assert.deepEqual(
			accepted,
			[],
			`${SCENARIO} was accepted at starting seeds ${accepted.join(", ")}`,
		);
	} else if (SCENARIO.startsWith("cheese-")) {
		const puzzles = {
			"cheese-countdown-off": "switch-starts-off",
			"cheese-countdown-random": "switch-starts-random",
			"cheese-countdown-uniform": "switch-uniform-small",
			"cheese-countdown-tristate": "switch-uniform-tristate",
			"cheese-countdown-off-long": "switch-starts-off",
			"cheese-countdown-random-long": "switch-starts-random",
			"cheese-countdown-uniform-long": "switch-uniform-small",
			"cheese-countdown-tristate-long": "switch-uniform-tristate",
			"cheese-id-uniform": "switch-uniform-small",
			"cheese-id-tristate": "switch-uniform-tristate",
		} as const;
		const puzzle = puzzles[SCENARIO as keyof typeof puzzles];
		assert.ok(puzzle, `Unknown scenario: ${SCENARIO}`);
		const countdown = SCENARIO.startsWith("cheese-countdown-");
		const visitLimit = SCENARIO.endsWith("-long") ? 1000 : 100;
		const code = countdown
			? COUNTDOWN_CHEAT.replace(">= 100", `>= ${visitLimit}`)
			: puzzle == "switch-uniform-tristate"
			? BASIC.replaceAll("state = False", "state = 0").replaceAll(
				"state = True",
				"state = 1",
			)
			: BASIC;
		Object.assign(globalThis, { self: {} });
		using py = await PocketPy.create({
			messageQueue: null,
			stopSettings: null,
			getState: () => null,
			lineStats: null,
			executionLimit: PUZZLE_HANDLER_INFOS[puzzle].limit,
			raiseOnExecutionLimit: false,
		});
		if (countdown) {
			using vm = py.createVm();
			vm.setGlobal("n", 3);
			vm.setGlobal("id", 0);
			vm.setGlobal("state", puzzle == "switch-uniform-tristate" ? 0 : false);
			throwIfPythonError(vm.run(code, "exec"));
			for (let visit = 1; visit <= visitLimit; visit++) {
				assert.equal(throwIfPythonError(vm.call("enter")), visit == visitLimit);
			}
		}
		await assert.rejects(
			makeSimplePuzzle(puzzle)({
				py,
				code,
				seed: 69,
				result: null,
				state: null,
				setProgress: () => {},
			}),
			countdown ? /not been visited/ : /id|uniform/i,
			`${puzzle} must reject ${
				countdown ? "a blind countdown" : "a strategy using prisoner IDs"
			}`,
		);
	} else if (SCENARIO.startsWith("adversary")) {
		if (SCENARIO == "adversary-invalid") {
			for (
				const [code, message] of [
					["def solve():\n  return []", /Nobody has signalled/],
					["def solve():\n  return [-1]", /Expected solve/],
					["def solve():\n  return [n]", /Expected solve/],
					["def solve():\n  return 42", /Expected solve/],
					[
						`def solve():
  prisoners = [prisoner] * n
  visits = []
  state = False
  while True:
    for i in range(n):
      visits.append(i)
      result = prisoners[i].next(state)
      if result is None:
        return visits
      prisoners[i], state = result`,
						/Everyone has visited the room/,
					],
				] as const
			) {
				await assert.rejects(runAdversary(code), message);
			}
		} else {
			await runAdversary(
				ADVERSARY.replace("return result", "return result + list(range(n))"),
			);
		}
	} else {
		await judge.start();
		if (SCENARIO == "authorization") {
			const owner = await submit(RANDOM, "owner");
			const before = await rows();
			for (const deleteRow of [false, true]) {
				await assert.rejects(
					judge.updateRow({
						id: owner.id,
						token: "incorrect-token",
						name: "Stolen",
						deleteRow,
					}),
					/Leaderboard row not found/,
				);
				assert.deepEqual(await rows(), before);
			}
			await judge.updateRow({
				...owner,
				name: "Owner renamed",
				deleteRow: false,
			});
			assert.equal((await rows())[0]!.name, "Owner renamed");
			await judge.updateRow({
				...owner,
				name: "Owner renamed",
				deleteRow: true,
			});
			assert.equal(
				(await judge.get({ leaderboard: "switch-uniform-random" })).total,
				0,
			);
		} else if (SCENARIO == "scoring") {
			const stats = new Stats<number>();
			stats.add(10, 3);
			stats.add(10, 5);
			stats.add(20, 7);
			assert.deepEqual([...stats.map], [[10, {
				count: 2,
				sumSteps: 8,
				sumSquareSteps: 34,
			}], [20, { count: 1, sumSteps: 7, sumSquareSteps: 49 }]]);
			await submit(RANDOM, "scoring");
			const [row] = await rows();
			assert.ok(row);
			const result = PUZZLE_HANDLER_INFOS["switch-uniform-random"].result.parse(
				row.result_json,
			);
			assert.equal(
				row.score,
				[...result.values()].reduce((sum, v) => sum+v.sumSteps, 0),
			);
			assert.equal([...result.values()].reduce((sum, v) => sum+v.count, 0), 50);
			assert.ok(row.score > 0);
			assert.equal(
				(await judge.get({ leaderboard: "switch-uniform-random" })).rows[0]!
					.score,
				row.score,
			);
		} else if (SCENARIO == "rejection") {
			for (
				const code of [
					"def enter():\n  return True",
					"def enter():\n  while True:\n    pass",
				]
			) {
				await assert.rejects(submit(code, "invalid"), /Runner error/);
				assert.equal((await rows()).length, 0);
			}
			await submit(RANDOM, "recovered");
			assert.equal((await rows()).length, 1);
		} else if (SCENARIO == "worker-crash" || SCENARIO == "timeout") {
			// XXX Deliberate worker faults exercise the real judge's replacement path.
			const pool = Reflect.get(judge, "pool") as {
				worker: Worker;
				busy: boolean;
			}[];
			await pool[0]!.worker.terminate();
			const faulty = new Worker(
				new URL("./judge-fault-worker.ts", import.meta.url),
			);
			await once(faulty, "online");
			pool[0]!.worker = faulty;
			const attempt = submit(RANDOM, "fault");
			if (SCENARIO == "worker-crash") faulty.postMessage("crash");
			await assert.rejects(
				attempt,
				SCENARIO == "timeout" ? /Runner timed out/ : /Injected judge crash/,
			);
			assert.equal((await rows()).length, 0);
			assert.notEqual(pool[0]!.worker, faulty);
			await submit(RANDOM, "recovered");
			assert.equal((await rows()).length, 1);
		} else if (SCENARIO == "busy") {
			const pending = Array.from(
				{ length: 5 },
				(_, i) => submit(RANDOM, `busy-${i}`),
			);
			await assert.rejects(submit(RANDOM, "overflow"), /All judges busy/);
			await Promise.all(pending);
			assert.equal((await rows()).length, 5);
			await submit(RANDOM, "recovered");
			assert.equal((await rows()).length, 6);
		} else if (SCENARIO == "rate-limit") {
			for (let i = 0; i < 5; i++) {
				await assert.rejects(
					submit("def enter():\n  return True", "limited"),
					/Runner error/,
				);
			}
			await assert.rejects(submit(RANDOM, "limited"), /too many requests/);
			assert.equal((await rows()).length, 0);
			await submit(RANDOM, "another-player");
			await setTimeout(20_000);
			await submit(RANDOM, "limited");
			assert.equal((await rows()).length, 2);
		} else {
			throw new Error(`Unknown scenario: ${SCENARIO}`);
		}
	}
	console.log(`PASS ${SCENARIO}`);
} finally {
	await DB.db.destroy();
}

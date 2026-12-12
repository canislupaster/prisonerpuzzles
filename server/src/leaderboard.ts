import type { LEADERBOARD_DATA, LeaderboardName, Rpc } from "@/shared/api";
import { PUZZLE_HANDLER_INFOS, type PuzzleTypes } from "@/shared/puzzle-types";
import type { MessageFromRunner, MessageToRunner } from "@/shared/puzzles";
import { AppError } from "@/shared/util";
import type { Context } from "hono";
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import type z from "zod";
import type { ServerEnv } from "./config";
import type { Database } from "./db";
import { createToken, getForwardedFor, hashToken, rateLimit } from "./security";

const NUM_WORKERS = 5;
const RUNNER_TIMEOUT_MS = 30_000;

export class Leaderboard {
	private readonly pool: { worker: Worker; busy: boolean }[] = [];
	private readonly submitRatelimiter;
	private stopping = false;

	constructor(private readonly env: ServerEnv, private readonly db: Database) {
		this.submitRatelimiter = rateLimit(5, 20_000, this.env);
	}

	private async startWorker(i: number) {
		// eslint-disable-next-line local/unused-disposable
		const worker = new Worker(
			new URL(import.meta.resolve("@/server/src/puzzle-worker.ts")),
			{
				resourceLimits: {
					maxOldGenerationSizeMb: 128,
					maxYoungGenerationSizeMb: 16,
				},
				name: `Judge ${i}`,
			},
		);
		this.pool[i] = { worker, busy: false };
	}

	async start() {
		for (let i = 0; i < NUM_WORKERS; i++) {
			await this.startWorker(i);
		}
	}

	private score<K extends LeaderboardName>(
		opt: { leaderboard: K; result: PuzzleTypes<K>["result"] },
	) {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		if (opt.leaderboard == "switch-uniform-random") {
			return [...opt.result.values()].map(v => v.sumSteps).reduce(
				(a, b) => a+b,
				0,
			);
		} else {
			return opt.leaderboard satisfies never;
		}
	}

	async get(
		{ leaderboard }: { leaderboard: LeaderboardName },
	): Promise<z.infer<typeof LEADERBOARD_DATA>> {
		const { total } = await this.db.db.selectFrom("leaderboard").select((
			{ fn },
		) => fn.countAll<number>().as("total")).where("deleted", "=", 0)
			.executeTakeFirstOrThrow();

		const rows = await this.db.db.selectFrom("leaderboard").selectAll().where(
			eb => eb("leaderboard", "=", leaderboard).and("deleted", "=", 0)
		).orderBy("score", "asc").limit(10_000).execute();

		return {
			rows: rows.map(x => ({
				name: x.name,
				result: x.result_json,
				created: x.created_at,
				score: x.score,
				id: x.id,
			})),
			total,
		};
	}

	async updateRow(
		{ id, token, name, deleteRow }: Rpc["updateLeaderboardRow"]["req"],
	) {
		const { numUpdatedRows } = await this.db.db.updateTable("leaderboard").set(
			eb => ({ name, deleted: deleteRow ? 1 : eb.ref("deleted") })
		).where(eb => eb("id", "=", id).and("token_hash", "=", hashToken(token)))
			.executeTakeFirstOrThrow();
		if (numUpdatedRows == 0n) throw new AppError("Leaderboard row not found");
	}

	async submit({ ctx, req }: { ctx: Context; req: Rpc["submit"]["req"] }) {
		await this.submitRatelimiter(ctx);

		const freeIndex = this.pool.findIndex(x => !x.busy);
		if (!this.pool[freeIndex]) {
			throw new AppError("All judges busy, damn do I have traffic?!");
		}
		const free = this.pool[freeIndex];

		let ok = false;
		try {
			free.busy = true;
			// garbage!
			const seed = createHash("sha256").update(this.env.SECRET_SEED).update(
				req.leaderboard,
			).digest().readUInt32LE(0);

			using stack = new DisposableStack();
			const resPromise = new Promise<MessageFromRunner>((res, rej) => {
				const onExit = () => {
					rej(new AppError("Judge stopped unexpectedly"));
				};
				stack.use(setTimeout(() => {
					rej(new AppError("Runner timed out"));
				}, RUNNER_TIMEOUT_MS));

				free.worker.on("message", res).on("error", rej).on("messageerror", rej)
					.on("exit", onExit);
				stack.defer(() => {
					free.worker.off("exit", onExit);
					free.worker.off("message", res).off("error", rej).off(
						"messageerror",
						rej,
					);
				});
			});

			free.worker.postMessage(
				{
					type: "run",
					code: req.code,
					puzzle: req.leaderboard,
					stopSettings: null,
					seed,
					// just abort if hit
					raiseOnExecutionLimit: false,
				} satisfies MessageToRunner,
			);

			const res = await resPromise;

			if (res.type == "error") {
				console.error("runner error", res.message);
				ok = true;
				throw new AppError("Runner error, maybe try other seeds");
			}

			// ???
			if (res.puzzle != req.leaderboard) {
				throw new AppError("Internal runner error");
			}

			if (res.result == null) {
				throw new AppError("No result set by runner");
			}

			ok = true;
			const score = this.score({
				leaderboard: req.leaderboard,
				result: PUZZLE_HANDLER_INFOS[res.puzzle].result.decode(res.result),
			});

			const token = createToken();
			const row = await this.db.db.insertInto("leaderboard").values({
				code: req.code,
				result_json: res.result,
				name: req.name,
				seed,
				leaderboard: req.leaderboard,
				score,
				ip: getForwardedFor(ctx, this.env),
				token_hash: hashToken(token),
				created_at: new Date(),
				deleted: 0,
			}).returningAll().executeTakeFirstOrThrow();

			return { id: row.id, token };
		} finally {
			if (!ok && !this.stopping) {
				void free.worker.terminate();
				await this.startWorker(freeIndex);
			}
			free.busy = false;
		}
	}

	[Symbol.dispose]() {
		this.stopping = true;
		this.pool.forEach(x => {
			void x.worker.terminate();
		});
	}
}

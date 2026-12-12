import { parseServerEnv } from "@/server/src/config";
import { Database } from "@/server/src/db";
import { expect, test } from "@playwright/test";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

test("database backup preserves leaderboard data", async ({}, info) => {
	await mkdir(info.outputDir, { recursive: true });
	const backupDir = info.outputPath("backups");
	const database = new Database(
		parseServerEnv({
			DEV: "1",
			SECRET_SEED: "backup-test",
			DATABASE_PATH: info.outputPath("database.sqlite"),
			BACKUP_PATH: backupDir,
			BACKUP_PERIOD_HOURS: 1,
			BACKUP_PRUNE_COUNT: 1,
		}),
	);
	try {
		await database.migrate();
		await database.db.insertInto("leaderboard").values({
			created_at: new Date(),
			leaderboard: "switch-uniform-random",
			name: "Backup test",
			token_hash: "test-token",
			code: "pass",
			result_json: {},
			seed: 1,
			score: 42,
			ip: "127.0.0.1",
			deleted: 0,
		}).execute();

		await database.backup();

		const files = await readdir(backupDir);
		expect(files).toEqual([expect.stringMatching(/^backup-\d+\.sqlite$/)]);
		using backup = new DatabaseSync(join(backupDir, files[0]!), {
			readOnly: true,
		});
		expect(backup.prepare("SELECT name, score FROM leaderboard").all()).toEqual(
			[{ name: "Backup test", score: 42 }],
		);
	} finally {
		await database.db.destroy();
	}
});

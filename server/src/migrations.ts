import type { Kysely } from "kysely";
import type { Migration, MigrationProvider } from "kysely/migration";

async function initialMigration(db: Kysely<unknown>) {
	await db.schema.createTable("leaderboard").addColumn(
		"id",
		"integer",
		column => column.primaryKey().autoIncrement(),
	).addColumn("deleted", "integer", column => column.notNull()).addColumn(
		"created_at",
		"text",
		column => column.notNull(),
	).addColumn("leaderboard", "text", column => column.notNull()).addColumn(
		"name",
		"text",
		column => column.notNull(),
	).addColumn("token_hash", "text", column => column.notNull()).addColumn(
		"code",
		"text",
		column => column.notNull(),
	).addColumn("result_json", "text", column => column.notNull()).addColumn(
		"seed",
		"integer",
		column => column.notNull(),
	).addColumn("score", "real", column => column.notNull()).addColumn(
		"ip",
		"text",
		column => column.notNull(),
	).execute();

	await db.schema.createIndex("leaderboard_score").on("leaderboard").columns([
		"leaderboard",
		"score",
	]).execute();
}

export const MIGRATION_PROVIDER: MigrationProvider = {
	async getMigrations() {
		return {
			"001_initial": {
				up: initialMigration,
				async down(db) {
					await db.schema.dropTable("leaderboard").ifExists().execute();
				},
			} satisfies Migration,
		};
	},
};

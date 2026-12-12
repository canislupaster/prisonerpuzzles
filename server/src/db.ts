import BetterSqliteDatabase from "better-sqlite3";
import {
	type Generated,
	Kysely,
	type KyselyPlugin,
	OperationNodeTransformer,
	type PluginTransformQueryArgs,
	type PluginTransformResultArgs,
	type PrimitiveValueListNode,
	type QueryResult,
	type RootOperationNode,
	SqliteDialect,
	type Transaction,
	type UnknownRow,
	type ValueNode,
} from "kysely";
import { Migrator } from "kysely/migration";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { ServerEnv } from "./config";
import { MIGRATION_PROVIDER } from "./migrations";

export type Schema = {
	leaderboard: Readonly<
		{
			id: Generated<number>;
			created_at: Date;
			leaderboard: string;
			name: string;
			token_hash: string;
			code: string;
			result_json: unknown;
			seed: number;
			score: number;
			ip: string;
			deleted: 0 | 1;
		}
	>;
};

export type DbExecutor = Kysely<Schema>;
export type DbTransaction = Transaction<Schema>;

class TransformPlugin implements KyselyPlugin {
	private readonly transformer = new Transformer();

	transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
		return this.transformer.transformNode(args.node);
	}

	async transformResult(
		args: PluginTransformResultArgs,
	): Promise<QueryResult<UnknownRow>> {
		return {
			...args.result,
			rows: args.result.rows.map(row =>
				Object.fromEntries(
					Object.entries(row).map(([key, value]) =>
						[
							key,
							key.endsWith("_json") && typeof value === "string"
								? JSON.parse(value)
								: key.endsWith("_at") && typeof value === "string"
								? new Date(value)
								: value,
						] as const
					),
				)
			),
		};
	}
}

class Transformer extends OperationNodeTransformer {
	override transformValue(node: ValueNode): ValueNode {
		return { ...super.transformValue(node), value: this.serialize(node.value) };
	}

	override transformPrimitiveValueList(
		node: PrimitiveValueListNode,
	): PrimitiveValueListNode {
		return {
			...super.transformPrimitiveValueList(node),
			values: node.values.map(value => this.serialize(value)),
		};
	}

	private serialize(value: unknown) {
		return value instanceof Date
			? value.toISOString()
			: value !== null && typeof value === "object"
			? JSON.stringify(value)
			: value;
	}
}

export class Database {
	readonly db: DbExecutor;
	private readonly sqlite: BetterSqliteDatabase.Database;
	private backupRunning = false;

	constructor(private readonly env: ServerEnv) {
		const sqliteDb = new BetterSqliteDatabase(env.DATABASE_PATH);
		sqliteDb.pragma("journal_mode = WAL");
		sqliteDb.pragma("synchronous = FULL");
		sqliteDb.pragma("foreign_keys = ON");
		this.sqlite = sqliteDb;
		this.db = new Kysely<Schema>({
			dialect: new SqliteDialect({ database: sqliteDb }),
			plugins: [new TransformPlugin()],
		});
	}

	async backup() {
		if (this.env.BACKUP_PATH === undefined || this.backupRunning) return;
		const backupPath = this.env.BACKUP_PATH;
		this.backupRunning = true;
		try {
			await mkdir(backupPath, { recursive: true });

			const existing = (await readdir(backupPath)).flatMap(name => {
				const match = /^backup-(\d+)\.sqlite$/.exec(name);
				return match ? [{ name, at: Number(match[1]) }] : [];
			}).sort((a, b) => a.at-b.at);

			const nowSeconds = Math.floor(Date.now()/1000);
			const latest = existing.at(-1);
			if (
				latest !== undefined
				&& nowSeconds-latest.at < this.env.BACKUP_PERIOD_HOURS*60*60
			) {
				return;
			}

			await this.sqlite.backup(
				path.join(backupPath, `backup-${nowSeconds}.sqlite`),
			);

			const oldest = existing[0];
			if (
				oldest !== undefined && existing.length+1 > this.env.BACKUP_PRUNE_COUNT
			) {
				await rm(path.join(backupPath, oldest.name));
			}
		} finally {
			this.backupRunning = false;
		}
	}

	async migrate() {
		const result = await new Migrator({
			db: this.db,
			provider: MIGRATION_PROVIDER,
		}).migrateToLatest();
		if (result.error !== undefined) {
			throw result.error instanceof Error
				? result.error
				: new Error("Database migration failed");
		}
	}

	async transaction<T>(operation: (trx: DbTransaction) => Promise<T>) {
		return this.db.transaction().execute(operation);
	}
}

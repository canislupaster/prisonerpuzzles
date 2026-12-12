import type { Context } from "hono";
import type { BlankEnv, BlankInput } from "hono/types";
import { join } from "path";
import { z } from "zod";

export type HonoContext = Context<BlankEnv, "*", BlankInput>;

export const CLIENT_DIST_DIR = join(import.meta.dirname, "../../client/dist/");

const BOOL = z.enum(["0", "1"]).optional().transform(value => value === "1");
const integer = (fallback: number) => z.coerce.number().int().default(fallback);
const OPTIONAL_STRING = z.string().min(1).optional().or(z.literal(""))
	.transform(value => value === "" ? undefined : value);

const orUndefined = <T extends Record<string, z.ZodType>>(x: T) =>
	z.object(x).or(
		z.object(
			Object.fromEntries(
				Object.entries(x).map(([k]) => [k, z.undefined()] as const),
			) as { [K in keyof T]: z.ZodUndefined },
		).partial(),
	);

const SERVER_ENV_SCHEMA = z.object({
	DEV: BOOL,
	RATELIMIT_DISABLE: BOOL,
	PORT: integer(8787),
	ROOT_URL: z.url().default("http://localhost:8787").transform(value =>
		value.replace(/\/$/, "")
	),
	DATABASE_PATH: z.string().default("db.sqlite"),
	TOKEN_NAME_FILE: z.string().optional(),
	SECRET_SEED: z.string(),
	GA_MEASUREMENT_ID: OPTIONAL_STRING,
}).and(
	orUndefined({
		BACKUP_PATH: z.string().min(1),
		BACKUP_PERIOD_HOURS: z.coerce.number().int().min(1),
		BACKUP_PRUNE_COUNT: z.coerce.number().int().min(1),
	}),
);

export type ServerEnv = Readonly<z.infer<typeof SERVER_ENV_SCHEMA>>;

export function parseServerEnv(
	source: Record<string, string | number | boolean | undefined>,
): ServerEnv {
	const parsed = SERVER_ENV_SCHEMA.parse(source);
	if (!parsed.DEV && source["ROOT_URL"] == undefined) {
		throw new Error("Missing explicit ROOT_URL in prod.");
	}
	return parsed;
}

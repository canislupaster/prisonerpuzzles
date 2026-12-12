import { AppError } from "@/shared/util";
import type { Context, MiddlewareHandler } from "hono";
import { createHash, randomBytes } from "node:crypto";
import type { ServerEnv } from "./config";

export function createToken() {
	return randomBytes(32).toString("base64url");
}

export function hashToken(token: string) {
	return createHash("sha256").update(token).digest("hex");
}

type LimitState = { count: number; resetAt: number };

export function getForwardedFor(context: Context, env: ServerEnv) {
	const forwardedFor = context.req.header("x-forwarded-for")?.split(",").at(-1)
		?.trim();
	if (!env.DEV && forwardedFor == null) {
		throw new AppError("Expected proxy");
	}
	return forwardedFor ?? "local";
}

export function rateLimit(max: number, windowMs: number, env: ServerEnv) {
	const entries = new Map<string, LimitState>();

	if (env.RATELIMIT_DISABLE && !env.DEV) {
		throw new Error("ratelimits should be enabled in prod");
	}

	return async (context: Context, next?: () => Promise<void>) => {
		if (env.RATELIMIT_DISABLE) {
			await next?.();
			return;
		}

		const key = getForwardedFor(context, env);
		const now = Date.now();
		const current = entries.get(key);
		if (!current || current.resetAt <= now) {
			entries.set(key, { count: 1, resetAt: now+windowMs });
		} else {
			current.count += 1;
			if (current.count > max) {
				throw new AppError(
					"That’s too many requests! Give it a rest.",
					"rate_limited",
				);
			}
		}
		await next?.();
	};
}

export function apiWrapper(): MiddlewareHandler {
	return async (context, next) => {
		context.header("cache-control", "no-store");
		if (context.req.header("sec-fetch-site") === "cross-site") {
			throw new AppError("Cross-site request rejected");
		}
		await next();
	};
}

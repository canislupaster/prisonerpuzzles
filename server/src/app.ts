import { SITEMAP_PATHS } from "@/shared/constants";
import { AppError } from "@/shared/util";
import { serve, type ServerType } from "@hono/node-server";
import { upgradeWebSocket } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { compress } from "hono/compress";
import { secureHeaders } from "hono/secure-headers";
import type { WSContext } from "hono/ws";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { clearInterval } from "node:timers";
import { WebSocket, WebSocketServer } from "ws";
import { CLIENT_DIST_DIR, type ServerEnv } from "./config";
import { Database } from "./db";
import { Leaderboard } from "./leaderboard";
import { Routes } from "./routes";
import { apiWrapper, rateLimit } from "./security";

// yeah so like closing the tab doesn't close the websocket, which is bad when u
// rely on leader to give room data to new peers. close it ourselves...
class WebSocketCloser {
	private sockets: { raw: WebSocket; ok: boolean }[] = [];
	private timer: NodeJS.Timeout;

	constructor() {
		this.timer = setInterval(() => {
			this.cleanup();
		}, 5000);
	}

	private cleanup() {
		this.sockets = this.sockets.filter(socket => {
			if (socket.raw.readyState != WebSocket.OPEN || !socket.ok) {
				if (socket.raw.readyState != WebSocket.CLOSED) {
					socket.raw.close(undefined, "No pong response");
				}
				return false;
			}
			socket.ok = false;
			socket.raw.ping();
			return true;
		});
	}

	add(ws: WSContext) {
		const raw = ws.raw as WebSocket;
		const wrapped = { raw, ok: true };
		raw.on("pong", () => {
			wrapped.ok = true;
		});
		this.sockets.push(wrapped);
	}

	[Symbol.dispose]() {
		clearInterval(this.timer);
		this.sockets = [];
	}
}

export class App {
	private stack = new DisposableStack();
	readonly database: Database;
	private readonly hono = new Hono();
	private readonly routes: Routes;
	private server: ServerType | undefined;
	private timer: NodeJS.Timeout | undefined;
	private readonly leaderboard;
	private readonly closer = this.stack.use(new WebSocketCloser());
	private readonly webSockets = new WebSocketServer({ noServer: true });

	constructor(readonly env: ServerEnv) {
		this.database = new Database(env);
		this.leaderboard = this.stack.use(new Leaderboard(env, this.database));
		this.routes = new Routes({
			db: this.database,
			env,
			leaderboard: this.leaderboard,
		});
		this.registerRoutes();
	}

	private async runTasks() {
		// currently just backup...
		try {
			await this.database.backup();
		} catch (error) {
			console.error("Database backup failed", error);
		}
	}

	async start() {
		await this.database.migrate();
		await this.runTasks();

		await this.leaderboard.start();

		const address = await new Promise<AddressInfo>(res => {
			this.server = serve({
				fetch: this.hono.fetch,
				port: this.env.PORT,
				websocket: { server: this.webSockets },
			}, res);
		});

		this.timer = setInterval(() => {
			void this.runTasks();
		}, 5*60*1000);
		this.stack.defer(() => {
			if (this.timer != null) {
				clearInterval(this.timer);
			}
		});

		return address;
	}

	async stop() {
		this.server?.close();
		for (const socket of this.webSockets.clients) socket.terminate();
		this.webSockets.close();
		this.stack.dispose();
		await this.database.db.destroy();
	}

	private registerRoutes() {
		// https://developers.google.com/tag-platform/security/guides/csp
		const gaEnabled = this.env.GA_MEASUREMENT_ID != null;
		const gaScript = gaEnabled ? ["https://www.googletagmanager.com"] : [];
		const gaImg = gaEnabled
			? ["https://*.google-analytics.com", "https://www.googletagmanager.com"]
			: [];
		const gaConnect = gaEnabled
			? [
				"https://*.google-analytics.com",
				"https://*.analytics.google.com",
				"https://www.googletagmanager.com",
			]
			: [];
		const gaFrame = gaEnabled ? ["https://www.googletagmanager.com"] : [];

		this.hono.use(
			"*",
			secureHeaders({
				crossOriginOpenerPolicy: "same-origin",
				crossOriginEmbedderPolicy: "require-corp",
				contentSecurityPolicy: {
					defaultSrc: ["'self'"],
					fontSrc: ["'self'", "data:"],
					imgSrc: ["'self'", "data:", "https://cdnjs.cloudflare.com", ...gaImg],
					styleSrc: ["'self'", "'unsafe-inline'"],
					scriptSrc: ["'self'", "'wasm-unsafe-eval'", ...gaScript],
					connectSrc: ["'self'", ...gaConnect],
					frameSrc: ["'self'", ...gaFrame],
				},
				referrerPolicy: "strict-origin-when-cross-origin",
			}),
		);

		this.hono.get(
			"/robots.txt",
			context =>
				context.text(
					[
						"User-agent: *",
						"Allow: /",
						"Disallow: /api/",
						"",
						`Sitemap: ${this.env.ROOT_URL}/sitemap.xml`,
						"",
					].join("\n"),
				),
		);

		this.hono.get("/sitemap.xml", () => {
			const locations = SITEMAP_PATHS.map(path =>
				`  <url><loc>${this.env.ROOT_URL}${path}</loc></url>`
			);
			return new Response(
				[
					"<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
					"<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">",
					...locations,
					"</urlset>",
					"",
				].join("\n"),
				{ headers: { "content-type": "application/xml; charset=UTF-8" } },
			);
		});

		this.hono.get(
			"/api",
			apiWrapper(),
			rateLimit(10, 5_000, this.env),
			upgradeWebSocket(c => ({
				onError: (_, ws) => {
					this.routes.close(ws);
					ws.close(undefined, "Websocket error");
				},
				onOpen: (_, ws) => {
					this.closer.add(ws);
				},
				onClose: (_, ws) => {
					this.routes.close(ws);
				},
				onMessage: (evt, ws) => {
					void this.routes.dispatch(ws, c, evt.data).catch((error: unknown) => {
						ws.close(
							undefined,
							error instanceof AppError ? error.message : "Internal error",
						);
					});
				},
			})),
		);

		this.hono.get("/health", context => context.json({ ok: true }));

		this.hono.on(
			"GET",
			["/404", "/404/", "/404/index.html"],
			context => context.notFound(),
		);

		this.hono.use(
			"/*",
			compress(),
			serveStatic({
				root: CLIENT_DIST_DIR,
				onFound: (path, context) => {
					// vite already hashes paths in assets/, probably safe
					if (path.startsWith(join(CLIENT_DIST_DIR, "assets/"))) {
						context.header(
							"Cache-Control",
							"public, max-age=31536000, immutable",
						);
					}
				},
			}),
		);

		this.hono.notFound(async c => {
			return c.html(
				await readFile(join(CLIENT_DIST_DIR, "404/index.html"), "utf8"),
				404,
			);
		});
	}
}

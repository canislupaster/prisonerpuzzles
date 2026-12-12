import {
	expect,
	type Locator,
	type Page,
	test as base,
} from "@playwright/test";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { buildClient } from "./build-client";
import { readRoom } from "./room.helpers";

const ROOT = join(import.meta.dirname, "..");

export const test = base.extend<
	{
		server: {
			root: string;
			backendRoot: string;
			databasePath: string;
			restart(): Promise<void>;
		};
		browserErrors: string[];
		clientMode: "vite" | "built";
	},
	{ viteCacheDir: string; animationFrameRate: number | null }
>({
	clientMode: ["vite", { option: true }],
	animationFrameRate: [30, { option: true, scope: "worker" }],
	browser: [async ({ browser, animationFrameRate }, use) => {
		const { newContext } = browser;
		browser.newContext = async options => {
			const context = await newContext.call(browser, options);
			await context.addInitScript(frameRate => {
				// XXX Skip the decorative shader while keeping 2D canvas available.
				const getContext = HTMLCanvasElement.prototype.getContext;
				HTMLCanvasElement.prototype.getContext = function(
					this: HTMLCanvasElement,
					type: string,
					options?: unknown,
				) {
					return type == "webgl2" ? null : getContext.call(this, type, options);
				} as typeof getContext;
				if (frameRate == null) return;

				const requestFrame = window.requestAnimationFrame.bind(window);
				const cancelFrame = window.cancelAnimationFrame.bind(window);
				const pendingFrames = new Map<number, number>();
				let nextId = 1;
				let lastFrame = -Infinity;
				window.requestAnimationFrame = callback => {
					const id = nextId++;
					const run: FrameRequestCallback = time => {
						if (time != lastFrame && time-lastFrame < 1000/frameRate-1) {
							pendingFrames.set(id, requestFrame(run));
							return;
						}
						lastFrame = time;
						pendingFrames.delete(id);
						callback(time);
					};
					pendingFrames.set(id, requestFrame(run));
					return id;
				};
				window.cancelAnimationFrame = id => {
					const frame = pendingFrames.get(id);
					if (frame != null) cancelFrame(frame);
					pendingFrames.delete(id);
				};
			}, animationFrameRate);
			return context;
		};
		try {
			await use(browser);
		} finally {
			browser.newContext = newContext;
		}
	}, { scope: "worker" }],
	viteCacheDir: [async ({}, use) => {
		const cacheDir = await mkdtemp(join(tmpdir(), "prisoners-vite-"));
		try {
			await use(cacheDir);
		} finally {
			await rm(cacheDir, { recursive: true, force: true });
		}
	}, { scope: "worker" }],
	server: async ({ clientMode, viteCacheDir }, use, info) => {
		await mkdir(info.outputDir, { recursive: true });
		const databasePath = join(info.outputDir, "database.sqlite");
		if (clientMode == "built" && !process.env["CI"]) {
			await info.attach("client build", {
				body: await buildClient(),
				contentType: "text/plain",
			});
		}
		let child: ChildProcess;
		let vite: ViteDevServer | undefined;
		let port = 0;
		let log = "";
		async function start() {
			child = spawn(process.execPath, [
				"--import",
				join(ROOT, "server/node_modules/tsx/dist/loader.mjs"),
				join(ROOT, "server/src/main.ts"),
			], {
				cwd: ROOT,
				env: {
					PATH: process.env["PATH"],
					HOME: process.env["HOME"],
					DEV: "1",
					PORT: `${port}`,
					ROOT_URL: "http://localhost:8787",
					DATABASE_PATH: databasePath,
					SECRET_SEED: "e2e-real-judge-seed",
					...(clientMode == "built"
						? { GA_MEASUREMENT_ID: "G-E2ETEST1234" }
						: {}),
				},
				stdio: ["ignore", "pipe", "pipe"],
			});
			await new Promise<void>((resolve, reject) => {
				const timeout = setTimeout(
					() => reject(new Error(`Server startup timed out\n${log}`)),
					30_000,
				);
				child.once("error", error => {
					clearTimeout(timeout);
					reject(error);
				});
				child.once("exit", code => {
					clearTimeout(timeout);
					reject(new Error(`Server exited (${code})\n${log}`));
				});
				child.stderr?.on("data", chunk => {
					log += chunk.toString();
				});
				child.stdout?.on("data", chunk => {
					log += chunk.toString();
					const match = /Listening on .*:(\d+)/.exec(log);
					if (match) {
						port = Number(match[1]);
						clearTimeout(timeout);
						resolve();
					}
				});
			});
		}
		async function stop() {
			if (child.exitCode != null || child.signalCode != null) return;
			await new Promise<void>(resolve => {
				child.once("exit", () => {
					clearTimeout(timeout);
					resolve();
				});
				const timeout = setTimeout(() => child.kill("SIGKILL"), 2000);
				child.kill("SIGTERM");
			});
		}
		async function restart() {
			await stop();
			log = "";
			await start();
		}
		try {
			await start();
			if (clientMode == "built") {
				await use({
					root: `http://localhost:${port}`,
					backendRoot: `http://localhost:${port}`,
					databasePath,
					restart,
				});
				return;
			}
			const environmentKeys = [
				"DEV_SERVER_URL",
				"ROOT_URL",
				"VITE_ROOT_URL",
				"VITE_GA_MEASUREMENT_ID",
			] as const;
			const environment = environmentKeys.map(key =>
				[key, process.env[key]] as const
			);
			try {
				process.env["DEV_SERVER_URL"] = `http://localhost:${port}`;
				process.env["ROOT_URL"] = `http://localhost:${port}`;
				vite = await createServer({
					root: join(ROOT, "client"),
					configFile: join(ROOT, "client/vite.config.ts"),
					mode: "dev",
					cacheDir: viteCacheDir,
					optimizeDeps: {
						entries: ["index.html", "src/pyright.ts", "src/puzzle-worker.ts"],
						include: ["path"],
					},
					server: { host: "localhost", port: 0, watch: null, hmr: false },
				});
			} finally {
				for (const [key, value] of environment) {
					if (value == null) delete process.env[key];
					else process.env[key] = value;
				}
			}
			const address = (await vite.listen()).httpServer?.address();
			if (typeof address != "object" || address == null) {
				throw new Error("Vite server has no listening address");
			}
			await use({
				root: `http://localhost:${address.port}`,
				backendRoot: `http://localhost:${port}`,
				databasePath,
				restart,
			});
		} finally {
			try {
				await vite?.close();
			} finally {
				await stop();
			}
			await writeFile(join(info.outputDir, "server.log"), log);
			await info.attach("server log", {
				path: join(info.outputDir, "server.log"),
				contentType: "text/plain",
			});
		}
	},
	baseURL: async ({ server }, use) => {
		await use(server.root);
	},
	browserErrors: async ({ context }, use, info) => {
		const errors: string[] = [];
		const watchPage = (page: Page) => {
			page.on("pageerror", error => errors.push(error.message));
			page.on("console", message => {
				if (message.type() == "error") errors.push(message.text());
			});
		};
		context.pages().forEach(watchPage);
		context.on("page", watchPage);
		await use(errors);
		await info.attach("browser errors", {
			body: errors.join("\n"),
			contentType: "text/plain",
		});
	},
});

export async function openPuzzle(page: Page) {
	await page.goto("/switch");
	await expect(page.locator("input[readonly]")).toHaveValue(
		/^[a-z]+-[a-z]+-[a-z]+$/,
	);
	await expect(page.locator("#first-strategy .cm-content")).toBeVisible();
}

export async function joinPeer(page: Page, peer: Page) {
	await peer.goto(page.url());
	await expect(peer.locator("input[readonly]")).toHaveValue(
		await page.locator("input[readonly]").inputValue(),
	);
	await expect(peer.locator("#first-strategy .cm-content")).toBeVisible();
}

export function editor(page: Page, id: string) {
	return page.locator(`#${id}`);
}

export async function enterCode(page: Page, id: string, code: string) {
	const content = editor(page, id).locator(".cm-content");
	await content.click();
	await content.press("ControlOrMeta+End");
	await page.keyboard.insertText(`\n${code}\n`);
	await expect(content).toContainText(code.split("\n").at(-1)!);
}

export function editorButtons(root: Locator) {
	return root.locator("div:has(> label input[name=seed])").getByRole("button");
}

export function runButton(root: Locator) {
	return editorButtons(root).first();
}

export async function revealSections(page: Page) {
	for (let i = 0; i < 3; i++) {
		const reveal = page.getByRole("button", {
			name: /I don.t care/,
			exact: true,
		});
		await reveal.first().click();
	}
}

export async function expectAccepted(root: Locator) {
	const error = root.getByRole("alert").filter({ hasText: "Runner error" })
		.locator("p").filter({ hasText: /\S/ }).first();
	const accepted = root.getByText("ACCEPTED", { exact: true });
	await expect.poll(
		async () => await error.isVisible() || await accepted.isVisible(),
		{ timeout: 120_000 },
	).toBe(true);
	await expect(error).not.toBeVisible({ timeout: 1 });
	await expect(accepted).toBeVisible();
}

export async function runAndExpectAccepted(page: Page, id: string) {
	const previous = (await readRoom(page)).editors.get(id)?.runState;
	const root = editor(page, id);
	await runButton(root).click();
	await expect.poll(async () => {
		const run = (await readRoom(page)).editors.get(id)?.runState;
		return run?.stopped?.reason == "done"
			&& (previous?.stopped?.reason != "done"
				|| run.started.getTime() != previous.started.getTime());
	}, { timeout: 120_000 }).toBe(true);
	const run = (await readRoom(page)).editors.get(id)?.runState;
	if (!run) throw new Error("Missing completed run");
	expect(run.error).toBeNull();
	expect(run.result).not.toBeNull();
	await expectAccepted(root);
}

export async function replaceCode(page: Page, id: string, code: string) {
	const content = editor(page, id).locator(".cm-content");
	await content.click();
	await content.press("ControlOrMeta+Home");
	await content.press("ControlOrMeta+Shift+End");
	await page.keyboard.insertText(`\n${code}\n`);
	await expect(content).toContainText(code.split("\n").at(-1)!);
}

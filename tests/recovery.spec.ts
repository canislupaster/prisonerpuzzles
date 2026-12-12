import { expect } from "@playwright/test";
import {
	editor,
	enterCode,
	joinPeer,
	openPuzzle,
	runButton,
	test,
} from "./helpers";

test("manual restart restores room synchronization after an interrupted RPC", async ({ page, browser, baseURL, viewport }) => {
	let createRequests = 0;
	let connections = 0;
	await page.routeWebSocket("**/api", socket => {
		connections++;
		const server = socket.connectToServer();
		socket.onMessage(async message => {
			const request = JSON.parse(message as string) as { method: string };
			if (request.method == "createRoom" && ++createRequests == 1) {
				await socket.close({ code: 1012, reason: "Test interrupted RPC" });
				await server.close();
			} else server.send(message);
		});
	});
	await page.goto("/switch");
	const alert = page.getByRole("alert").filter({
		hasText: "Syncing room state",
	});
	await expect(alert).toBeVisible();
	await expect(alert).toContainText("Connection closed");
	await expect.poll(() => connections).toBeGreaterThan(1);
	expect(createRequests).toBe(1);
	await alert.getByRole("button", { name: "Dismiss", exact: true }).click();
	await expect(alert).not.toBeVisible();
	await expect(page.locator("input[readonly]")).toHaveValue(
		/^[a-z]+-[a-z]+-[a-z]+$/,
	);
	expect(createRequests).toBe(2);
	await enterCode(page, "first-strategy", "# saved-after-manual-restart");
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await context.newPage();
		await joinPeer(page, peer);
		await expect(editor(peer, "first-strategy")).toContainText(
			"saved-after-manual-restart",
		);
		await enterCode(peer, "first-strategy", "# synced-after-manual-restart");
		await expect(editor(page, "first-strategy")).toContainText(
			"synced-after-manual-restart",
		);
	} finally {
		await context.close();
	}
});

test("starting a new room stops the previous room's paused runner", async ({ page }) => {
	await openPuzzle(page);
	const root = editor(page, "first-strategy");
	await enterCode(
		page,
		"first-strategy",
		"def enter():\n  raise ValueError('old room')",
	);
	await runButton(root).click();
	await expect(root.getByText("ValueError raised", { exact: false }))
		.toBeVisible();
	const runner = page.workers().find(worker =>
		worker.url().includes("puzzle-worker")
	);
	if (!runner) throw new Error("Missing puzzle runner");
	const code = await page.locator("input[readonly]").inputValue();
	await page.getByRole("button", { name: "New room", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", {
		name: "New room",
		exact: true,
	}).click();
	await expect(page.locator("input[readonly]")).not.toHaveValue(code);
	await expect.poll(() => page.workers().includes(runner)).toBe(false);
	await expect(root.locator(".cm-content")).not.toContainText("old room");
	await enterCode(page, "first-strategy", "# new room");
});

test("a peer can edit after the leader closes", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	try {
		await openPuzzle(page);
		const peer = await context.newPage();
		await joinPeer(page, peer);
		await enterCode(page, "first-strategy", "# before-leader-left");
		await expect(editor(peer, "first-strategy")).toContainText(
			"before-leader-left",
		);
		await page.close();
		await enterCode(peer, "first-strategy", "# after-leader-left");
		const lateContext = await browser.newContext({ baseURL, viewport });
		try {
			const late = await lateContext.newPage();
			await joinPeer(peer, late);
			await expect(editor(late, "first-strategy")).toContainText(
				"after-leader-left",
			);
		} finally {
			await lateContext.close();
		}
	} finally {
		await context.close();
	}
});

test("server restart reconnects and preserves browser-saved code", async ({ page, server }) => {
	await openPuzzle(page);
	await enterCode(page, "first-strategy", "# before-server-restart");
	await server.restart();
	await expect(page.getByText("Reconnecting...", { exact: true })).not
		.toBeVisible({ timeout: 30_000 });
	await enterCode(page, "first-strategy", "# after-server-restart");
	await page.reload();
	await expect(editor(page, "first-strategy")).toContainText(
		"before-server-restart",
	);
	await expect(editor(page, "first-strategy")).toContainText(
		"after-server-restart",
	);
});

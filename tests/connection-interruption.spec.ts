import { expect, type Page } from "@playwright/test";
import {
	editor,
	editorButtons,
	enterCode,
	joinPeer,
	openPuzzle,
	runButton,
	test,
} from "./helpers";
import { readRoom } from "./room.helpers";

async function expectRoomContent(page: Page, text: string) {
	await expect.poll(async () => {
		const room = await readRoom(page);
		return room.editors.get("first-strategy")?.content;
	}).toContain(text);
}

test("an interrupted join falls back to a new room", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const anchor = await context.newPage();
		await openPuzzle(anchor);
		await enterCode(anchor, "first-strategy", "# original-room-survives");
		let dropped = false;
		let connections = 0;
		await page.routeWebSocket("**/api", socket => {
			connections++;
			const server = socket.connectToServer();
			socket.onMessage(async message => {
				const request = JSON.parse(message as string) as { method: string };
				if (!dropped && request.method == "joinRoom") {
					dropped = true;
					await socket.close({
						code: 1012,
						reason: "Test interrupted request",
					});
					await server.close();
				} else server.send(message);
			});
		});
		await page.goto(anchor.url());
		await expect.poll(() => dropped).toBe(true);
		await expect.poll(() => connections).toBeGreaterThan(1);
		const roomCode = page.locator("input[readonly]");
		await expect(roomCode).toHaveValue(/^[a-z]+-[a-z]+-[a-z]+$/);
		await expect(roomCode).not.toHaveValue(
			await anchor.locator("input[readonly]").inputValue(),
		);
		await enterCode(page, "first-strategy", "# edit-in-fallback-room");
		await expectRoomContent(page, "edit-in-fallback-room");
		await page.reload();
		await expect(editor(page, "first-strategy")).toContainText(
			"edit-in-fallback-room",
		);
		await expectRoomContent(anchor, "original-room-survives");
		await expect(editor(anchor, "first-strategy")).not.toContainText(
			"edit-in-fallback-room",
		);
	} finally {
		await context.close();
	}
});

test("a peer can stop and rerun after the leader leaves during a paused run", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	try {
		await openPuzzle(page);
		const peer = await context.newPage();
		await joinPeer(page, peer);
		await enterCode(
			page,
			"first-strategy",
			"def enter():\n  raise ValueError('leader-paused')",
		);
		await runButton(editor(page, "first-strategy")).click();
		await expect(editor(peer, "first-strategy")).toContainText(
			"ValueError raised",
		);
		await page.close();
		const root = editor(peer, "first-strategy");
		await editorButtons(root).nth(2).click();
		await enterCode(peer, "first-strategy", "def enter():\n  return True");
		await runButton(root).click();
		await expect(root).toContainText(
			"One or more prisoners have not been visited",
		);
		await expect(root).toContainText("Finished");
		await expect(root.getByText("ACCEPTED", { exact: true })).not.toBeVisible();
	} finally {
		await context.close();
	}
});

test("an edit whose send fails is not applied to the shared document", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	try {
		await openPuzzle(page);
		await enterCode(page, "first-strategy", "# acknowledged-before-drop");
		const peer = await context.newPage();
		let dropped = false;
		let connections = 0;
		await peer.routeWebSocket("**/api", socket => {
			connections++;
			const server = socket.connectToServer();
			socket.onMessage(async message => {
				const request = JSON.parse(message as string) as {
					method: string;
					req: { type?: string };
				};
				if (
					!dropped && request.method == "sendRoomUpdate"
					&& request.req.type == "editorUpdate"
				) {
					dropped = true;
					await socket.close({ code: 1012, reason: "Test rejected edit send" });
					await server.close();
				} else server.send(message);
			});
		});
		await joinPeer(page, peer);
		const content = editor(peer, "first-strategy").locator(".cm-content");
		await content.click();
		await content.press("ControlOrMeta+End");
		await peer.keyboard.insertText("\n# unacknowledged-edit\n");
		await expect.poll(() => dropped).toBe(true);
		await expect.poll(() => connections).toBeGreaterThan(1);
		await expect(peer.getByText("Reconnecting...", { exact: true })).not
			.toBeVisible();
		for (const player of [page, peer]) {
			await expect(editor(player, "first-strategy")).toContainText(
				"acknowledged-before-drop",
			);
			await expect(editor(player, "first-strategy")).not.toContainText(
				"unacknowledged-edit",
			);
		}
		await enterCode(peer, "first-strategy", "# edit-after-failed-send");
		await expectRoomContent(peer, "edit-after-failed-send");
		await peer.reload();
		await expect(editor(peer, "first-strategy")).toContainText(
			"edit-after-failed-send",
		);
		await expect(editor(peer, "first-strategy")).not.toContainText(
			"unacknowledged-edit",
		);
	} finally {
		await context.close();
	}
});

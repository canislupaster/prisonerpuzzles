import { expect } from "@playwright/test";
import { editor, enterCode, joinPeer, openPuzzle, test } from "./helpers";

test("concurrent edits converge and reach a late joiner", async ({ page, browser, baseURL, viewport }) => {
	const peerContext = await browser.newContext({ baseURL, viewport });
	const lateContext = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await peerContext.newPage();
		await openPuzzle(page);
		await joinPeer(page, peer);
		await Promise.all([
			enterCode(page, "first-strategy", "# Alice"),
			enterCode(peer, "first-strategy", "# Bob"),
		]);
		for (const player of [page, peer]) {
			await expect(editor(player, "first-strategy")).toContainText("# Alice");
			await expect(editor(player, "first-strategy")).toContainText("# Bob");
		}
		const late = await lateContext.newPage();
		await joinPeer(page, late);
		await expect(editor(late, "first-strategy")).toContainText("# Alice");
		await expect(editor(late, "first-strategy")).toContainText("# Bob");
		await expect.poll(async () =>
			editor(peer, "first-strategy").locator(".cm-content").evaluate(
				element => {
					const copy = element.cloneNode(true) as HTMLElement;
					copy.querySelectorAll(".cm-collab-member-widget, .cm-collab-cursor")
						.forEach(widget => widget.remove());
					return copy.textContent;
				},
			)
		).toBe(
			await editor(page, "first-strategy").locator(".cm-content").evaluate(
				element => {
					const copy = element.cloneNode(true) as HTMLElement;
					copy.querySelectorAll(".cm-collab-member-widget, .cm-collab-cursor")
						.forEach(widget => widget.remove());
					return copy.textContent;
				},
			),
		);
	} finally {
		await peerContext.close();
		await lateContext.close();
	}
});

test("a separate room does not receive edits", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await context.newPage();
		await openPuzzle(page);
		await openPuzzle(peer);
		await enterCode(page, "first-strategy", "# private-room-marker");
		await enterCode(peer, "first-strategy", "# other-room-marker");
		await expect(editor(peer, "first-strategy")).not.toContainText(
			"private-room-marker",
		);
		await expect(editor(page, "first-strategy")).not.toContainText(
			"other-room-marker",
		);
	} finally {
		await context.close();
	}
});

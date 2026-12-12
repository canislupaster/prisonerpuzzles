import { expect, type Page } from "@playwright/test";
import { editor, enterCode, joinPeer, openPuzzle, test } from "./helpers";

async function documentText(page: Page) {
	return editor(page, "first-strategy").locator(".cm-content").evaluate(
		element => {
			const copy = element.cloneNode(true) as HTMLElement;
			copy.querySelectorAll(".cm-collab-member-widget, .cm-collab-cursor")
				.forEach(widget => widget.remove());
			return copy.textContent;
		},
	);
}

for (const operation of ["replace", "delete"]) {
	test(`overlapping ${operation} edits converge and reach a late joiner`, async ({ page, browser, baseURL, viewport }) => {
		await openPuzzle(page);
		const context = await browser.newContext({ baseURL, viewport });
		const lateContext = await browser.newContext({ baseURL, viewport });
		try {
			const peer = await context.newPage();
			await joinPeer(page, peer);
			await enterCode(page, "first-strategy", "# overlap: abcdefghij");
			await expect(editor(peer, "first-strategy")).toContainText(
				"# overlap: abcdefghij",
			);
			for (const player of [page, peer]) {
				const line = editor(player, "first-strategy").locator(".cm-line")
					.filter({ hasText: /^# overlap: abcdefghij$/ });
				await line.click();
				await player.keyboard.press("End");
				await player.keyboard.press("Shift+Home");
			}
			await Promise.all([page, peer].map(async (player, i) => {
				if (operation == "replace") {
					await player.keyboard.insertText(
						i == 0 ? "# Alice replacement" : "# Bob replacement",
					);
				} else await player.keyboard.press("Backspace");
			}));
			await expect.poll(async () =>
				await documentText(page) == await documentText(peer)
			).toBe(true);
			for (const player of [page, peer]) {
				await expect(editor(player, "first-strategy")).not.toContainText(
					"abcdefghij",
				);
				if (operation == "replace") {
					await expect(editor(player, "first-strategy")).toContainText(
						"Alice replacement",
					);
					await expect(editor(player, "first-strategy")).toContainText(
						"Bob replacement",
					);
				}
			}
			const late = await lateContext.newPage();
			await joinPeer(page, late);
			await expect.poll(() => documentText(late)).toBe(
				await documentText(page),
			);
			await enterCode(late, "first-strategy", "# editable-after-overlap");
			await expect(editor(peer, "first-strategy")).toContainText(
				"editable-after-overlap",
			);
		} finally {
			await context.close();
			await lateContext.close();
		}
	});
}

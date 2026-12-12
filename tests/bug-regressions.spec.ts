import { expect } from "@playwright/test";
import { editor, enterCode, joinPeer, openPuzzle, test } from "./helpers";

test("fresh players repeatedly create rooms and restore their editors without browser errors", async ({ browser, baseURL, viewport }) => {
	test.setTimeout(300_000);
	for (let attempt = 1; attempt <= 2; attempt++) {
		await test.step(`fresh room ${attempt}`, async () => {
			const contexts = await Promise.all([
				browser.newContext({ baseURL, viewport }),
				browser.newContext({ baseURL, viewport }),
				browser.newContext({ baseURL, viewport }),
			]);
			const errors: string[] = [];
			for (const context of contexts) {
				context.on("page", page => {
					page.on("pageerror", error => errors.push(error.message));
				});
			}
			try {
				const page = await contexts[0]!.newPage();
				await openPuzzle(page);
				const peer = await contexts[1]!.newPage();
				await joinPeer(page, peer);
				const marker = `# startup-attempt-${attempt}`;
				await enterCode(page, "first-strategy", marker);
				await expect(editor(peer, "first-strategy")).toContainText(marker);
				await page.reload();
				await expect(editor(page, "first-strategy")).toContainText(marker);
				const late = await contexts[2]!.newPage();
				await joinPeer(page, late);
				await expect(editor(late, "first-strategy")).toContainText(marker);
				expect(errors).toEqual([]);
			} finally {
				if (errors.length > 0) {
					await test.info().attach(`fresh room ${attempt} uncaught errors`, {
						body: errors.join("\n"),
						contentType: "text/plain",
					});
				}
				await Promise.all(contexts.map(context => context.close()));
			}
		});
	}
});

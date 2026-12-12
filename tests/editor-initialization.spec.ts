import { expect } from "@playwright/test";
import { editor, enterCode, openPuzzle, test } from "./helpers";

for (const delayedMember of ["leader", "follower"]) {
	test(`edits survive delayed ${delayedMember} editor initialization`, async ({ page, browser, baseURL, viewport }) => {
		const context = await browser.newContext({ baseURL, viewport });
		const peer = await context.newPage();
		const delayed = delayedMember == "leader" ? page : peer;
		const writer = delayedMember == "leader" ? peer : page;
		const ready = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const errors: string[] = [];
		let receivedUpdate = false;
		for (const player of [page, peer]) {
			player.on("pageerror", error => errors.push(error.message));
			player.on("console", message => {
				if (
					message.type() == "error"
					&& /unknown editor|CodeMirror update error|call stack/i.test(
						message.text(),
					)
				) errors.push(message.text());
			});
		}
		delayed.on("websocket", socket => {
			socket.on("framereceived", ({ payload }) => {
				const message = JSON.parse(payload.toString()) as {
					type: string;
					message?: { type: string; editorId?: string };
				};
				if (
					message.message?.type == "editorUpdate"
					&& message.message.editorId == "first-strategy"
				) receivedUpdate = true;
			});
		});
		await delayed.route(/\/src\/editor\.ts(?:\?.*)?$/, async route => {
			ready.resolve();
			await release.promise;
			await route.continue();
		});
		try {
			if (delayedMember == "leader") {
				await page.goto("/switch", { waitUntil: "domcontentloaded" });
				await expect(page.locator("input[readonly]")).toHaveValue(
					/^[a-z]+-[a-z]+-[a-z]+$/,
				);
			} else {
				await openPuzzle(page);
			}
			const code = await page.locator("input[readonly]").inputValue();
			await peer.goto(`/switch?code=${code}`, {
				waitUntil: "domcontentloaded",
			});
			await expect(peer.locator("input[readonly]")).toHaveValue(code);
			await ready.promise;
			await expect(editor(delayed, "first-strategy").locator(".cm-content"))
				.toHaveCount(0);
			await expect(editor(writer, "first-strategy").locator(".cm-content"))
				.toBeVisible();
			const marker = `# edit-before-${delayedMember}-editor`;
			await enterCode(writer, "first-strategy", marker);
			await expect.poll(() => receivedUpdate).toBe(true);
			release.resolve();
			for (const player of [page, peer]) {
				await expect(editor(player, "first-strategy")).toContainText(marker);
			}
			await enterCode(delayed, "first-strategy", "# edit-after-initialization");
			await expect(editor(writer, "first-strategy")).toContainText(
				"# edit-after-initialization",
			);
			expect(errors).toEqual([]);
		} finally {
			release.resolve();
			await context.close();
		}
	});
}

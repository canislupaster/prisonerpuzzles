import { ROOM_STATE } from "@/shared/api";
import { expect } from "@playwright/test";
import { editor, enterCode, joinPeer, openPuzzle, test } from "./helpers";
import { exportRoom, importRoom } from "./room.helpers";

test("export and import preserve code, hints, and seeds in a fresh shared room", async ({ page, browser, baseURL, viewport }) => {
	await openPuzzle(page);
	await enterCode(page, "first-strategy", "# exported-strategy");
	await page.getByRole("button", { name: "Show hint", exact: true }).first()
		.click();
	await editor(page, "first-strategy").locator("input[name=seed]").fill(
		"76543",
	);
	await page.getByRole("heading", { name: /Multiplayer mode/ }).click();
	const original = await page.locator("input[readonly]").inputValue();
	let json = "";
	await expect.poll(async () => {
		json = await exportRoom(page);
		return ROOM_STATE.parse(JSON.parse(json)).editors.get("first-strategy")
			?.seed;
	}).toBe(76543);
	await page.getByRole("button", { name: "New room", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", {
		name: "New room",
		exact: true,
	}).click();
	await expect(editor(page, "first-strategy")).not.toContainText(
		"exported-strategy",
	);
	const cleared = await page.locator("input[readonly]").inputValue();
	await importRoom(page, json);
	await expect(page.locator("input[readonly]")).not.toHaveValue(cleared);
	await expect(page.locator("input[readonly]")).not.toHaveValue(original);
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await context.newPage();
		await joinPeer(page, peer);
		for (const player of [page, peer]) {
			await expect(editor(player, "first-strategy")).toContainText(
				"exported-strategy",
			);
			await expect(editor(player, "first-strategy").locator("input[name=seed]"))
				.toHaveValue("76543");
			await expect(
				player.getByText(
					"The prisoners can meet beforehand. How can this help?",
					{ exact: true },
				),
			).toBeVisible();
		}
		await enterCode(peer, "first-strategy", "# after-import");
		await expect(editor(page, "first-strategy")).toContainText("after-import");
		await page.reload();
		await expect(editor(page, "first-strategy")).toContainText(
			"exported-strategy",
		);
	} finally {
		await context.close();
	}
});

for (const json of ["{invalid json", "{\"code\":\"incomplete-room\"}"]) {
	test(`invalid import preserves the current room: ${json}`, async ({ page }) => {
		await openPuzzle(page);
		await enterCode(page, "first-strategy", "# keep-this-work");
		const code = await page.locator("input[readonly]").inputValue();
		await importRoom(page, json);
		await expect(page.getByRole("alert").filter({ hasText: "Importing room" }))
			.toBeVisible();
		await expect(page.locator("input[readonly]")).toHaveValue(code);
		await expect(editor(page, "first-strategy")).toContainText(
			"keep-this-work",
		);
		await page.reload();
		await expect(editor(page, "first-strategy")).toContainText(
			"keep-this-work",
		);
	});
}

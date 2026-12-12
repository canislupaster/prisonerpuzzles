import { expect } from "@playwright/test";
import { editor, enterCode, joinPeer, openPuzzle, test } from "./helpers";

test("home links to the puzzle and back", async ({ page, browserErrors }) => {
	await page.goto("/");
	await expect(page.getByAltText("Prisoner puzzles", { exact: true }))
		.toBeVisible();
	await page.getByRole("link", { name: /A 1-bit communication puzzle/ })
		.click();
	await expect(page.locator("#first-strategy .cm-content")).toBeVisible();
	await page.getByRole("link", { name: "All puzzles" }).click();
	await expect(page.getByAltText("Prisoner puzzles", { exact: true }))
		.toBeVisible();
	expect(browserErrors).toEqual([]);
});

test.skip("refresh immediately after editing restores code", async ({ page }) => {
	await openPuzzle(page);
	await enterCode(page, "first-strategy", "# saved-before-refresh");
	await page.reload();
	await expect(editor(page, "first-strategy")).toContainText(
		"# saved-before-refresh",
	);
});

test("unknown room code shows a useful error", async ({ page }) => {
	await openPuzzle(page);
	await page.locator("input[name=\"code\"]").fill("room-that-does-not-exist");
	await page.getByRole("button", { name: "Join", exact: true }).click();
	await expect(page.getByText("Room not found!", { exact: true }))
		.toBeVisible();
});

test("new room can be cancelled and then clears progress", async ({ page }) => {
	await openPuzzle(page);
	await enterCode(page, "first-strategy", "# old-room-progress");
	const original = await page.locator("input[readonly]").inputValue();
	await page.getByRole("button", { name: "New room", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Cancel" })
		.click();
	await expect(page.locator("input[readonly]")).toHaveValue(original);
	await page.getByRole("button", { name: "New room", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", {
		name: "New room",
		exact: true,
	}).click();
	await expect(page.locator("input[readonly]")).not.toHaveValue(original);
	await expect(editor(page, "first-strategy")).not.toContainText(
		"old-room-progress",
	);
});

test("switching existing rooms restores their code and isolates later edits", async ({ page, browser, baseURL, viewport }) => {
	const peerContext = await browser.newContext({ baseURL, viewport });
	const anchorContext = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await peerContext.newPage();
		await openPuzzle(page);
		await joinPeer(page, await anchorContext.newPage());
		await openPuzzle(peer);
		const firstRoom = await page.locator("input[readonly]").inputValue();
		const secondRoom = await peer.locator("input[readonly]").inputValue();
		await enterCode(page, "first-strategy", "# first-room-code");
		await enterCode(peer, "first-strategy", "# second-room-code");
		await page.locator("input[name=\"code\"]").fill(secondRoom);
		await page.getByRole("button", { name: "Join", exact: true }).click();
		await expect(page.locator("input[readonly]")).toHaveValue(secondRoom);
		await expect(editor(page, "first-strategy")).toContainText(
			"second-room-code",
		);
		await expect(editor(page, "first-strategy")).not.toContainText(
			"first-room-code",
		);
		await enterCode(page, "first-strategy", "# edited-after-joining");
		await expect(editor(peer, "first-strategy")).toContainText(
			"edited-after-joining",
		);
		await page.locator("input[name=\"code\"]").fill(firstRoom);
		await page.getByRole("button", { name: "Join", exact: true }).click();
		await expect(page.locator("input[readonly]")).toHaveValue(firstRoom);
		await expect(editor(page, "first-strategy")).toContainText(
			"first-room-code",
		);
		await enterCode(peer, "first-strategy", "# peer-after-leaving");
		await expect(editor(peer, "first-strategy")).toContainText(
			"peer-after-leaving",
		);
		await enterCode(page, "first-strategy", "# back-in-first-room");
		await expect(editor(page, "first-strategy")).not.toContainText(
			"second-room-code",
		);
		await expect(editor(page, "first-strategy")).not.toContainText(
			"peer-after-leaving",
		);
		await expect(editor(peer, "first-strategy")).not.toContainText(
			"back-in-first-room",
		);
		await page.reload();
		await expect(page.locator("input[readonly]")).toHaveValue(firstRoom);
		await expect(editor(page, "first-strategy")).toContainText(
			"back-in-first-room",
		);
	} finally {
		await peerContext.close();
		await anchorContext.close();
	}
});

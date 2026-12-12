import { expect } from "@playwright/test";
import { joinPeer, openPuzzle, test } from "./helpers";

test("hints can be revealed and stay revealed after refresh", async ({ page }) => {
	await openPuzzle(page);
	await page.getByRole("button", { name: "Show hint", exact: true }).first()
		.click();
	const hint = page.getByText(
		"The prisoners can meet beforehand. How can this help?",
		{ exact: true },
	);
	await expect(hint).toBeVisible();
	await page.reload();
	await expect(hint).toBeVisible();
});

test("solution confirmation can be cancelled before revealing", async ({ page }) => {
	await openPuzzle(page);
	await page.getByRole("button", { name: "Spoil solution", exact: true })
		.first().click();
	await page.getByRole("dialog").getByRole("button", {
		name: "Cancel",
		exact: true,
	}).click();
	await expect(
		page.getByRole("button", { name: "Spoil solution", exact: true }).first(),
	).toBeVisible();
	await page.getByRole("button", { name: "Spoil solution", exact: true })
		.first().click();
	await page.getByRole("dialog").getByRole("button", {
		name: "Spoil it",
		exact: true,
	}).click();
	await expect(page.locator("#first-strategy-solution")).toBeVisible();
	await page.reload();
	await expect(page.locator("#first-strategy-solution")).toBeVisible();
});

test("hint tabs unlock in order and share progress with current and late players", async ({ page, browser, baseURL, viewport }) => {
	const peerContext = await browser.newContext({ baseURL, viewport });
	const lateContext = await browser.newContext({ baseURL, viewport });
	try {
		await openPuzzle(page);
		const peer = await peerContext.newPage();
		await joinPeer(page, peer);
		const hints = page.getByRole("heading", { name: "Hints", exact: true })
			.first().locator("..").locator("..");
		const peerHints = peer.getByRole("heading", { name: "Hints", exact: true })
			.first().locator("..").locator("..");
		await expect(hints.getByRole("button", { name: "#2", exact: true }))
			.toBeDisabled();
		await expect(hints.getByRole("button", { name: "#3", exact: true }))
			.toBeDisabled();
		await hints.getByRole("button", { name: "Show hint", exact: true }).first()
			.click();
		await expect(hints.getByRole("button", { name: "#2", exact: true }))
			.toBeEnabled();
		await peerHints.getByRole("button", { name: "#2", exact: true }).click();
		await peerHints.getByRole("button", { name: "Show hint", exact: true })
			.first().click();
		await expect(hints.getByRole("button", { name: "#3", exact: true }))
			.toBeEnabled();
		await hints.getByRole("button", { name: "#3", exact: true }).click();
		await hints.getByRole("button", { name: "Show hint", exact: true }).last()
			.click();
		await expect(hints.getByRole("button", { name: "Show hint", exact: true }))
			.toHaveCount(0);
		await expect(
			peerHints.getByRole("button", { name: "Show hint", exact: true }),
		).toHaveCount(0);
		const finalHint =
			"If one prisoner is the “leader,” how can they count the others?";
		await expect(hints.getByText(finalHint, { exact: true })).toBeVisible();
		await expect(peerHints.getByText(finalHint, { exact: true })).toBeVisible();
		const late = await lateContext.newPage();
		await joinPeer(page, late);
		await expect(late.getByText(finalHint, { exact: true })).toBeVisible();
		await late.getByRole("button", { name: "#1", exact: true }).first().click();
		await expect(
			page.getByText("The prisoners can meet beforehand. How can this help?", {
				exact: true,
			}),
		).toBeVisible();
		await page.reload();
		await expect(hints.getByRole("button", { name: "#3", exact: true }))
			.toBeEnabled();
		await hints.getByRole("button", { name: "#3", exact: true }).click();
		await expect(hints.getByText(finalHint, { exact: true })).toBeVisible();
	} finally {
		await peerContext.close();
		await lateContext.close();
	}
});

test("hint progress follows its room when switching away and back", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	const anchorContext = await browser.newContext({ baseURL, viewport });
	try {
		await openPuzzle(page);
		const originalRoom = await page.locator("input[readonly]").inputValue();
		await joinPeer(page, await anchorContext.newPage());
		await page.getByRole("button", { name: "Show hint", exact: true }).first()
			.click();
		const peer = await context.newPage();
		await openPuzzle(peer);
		const otherRoom = await peer.locator("input[readonly]").inputValue();
		await page.locator("input[name=\"code\"]").fill(otherRoom);
		await page.getByRole("button", { name: "Join", exact: true }).click();
		await expect(page.locator("input[readonly]")).toHaveValue(otherRoom);
		await expect(page.getByRole("button", { name: "#2", exact: true }).first())
			.toBeDisabled();
		await expect(
			page.getByRole("button", { name: "Show hint", exact: true }).first(),
		).toBeVisible();
		await page.locator("input[name=\"code\"]").fill(originalRoom);
		await page.getByRole("button", { name: "Join", exact: true }).click();
		await expect(page.locator("input[readonly]")).toHaveValue(originalRoom);
		await expect(page.getByRole("button", { name: "#2", exact: true }).first())
			.toBeEnabled();
		await expect(
			page.getByText("The prisoners can meet beforehand. How can this help?", {
				exact: true,
			}),
		).toBeVisible();
	} finally {
		await context.close();
		await anchorContext.close();
	}
});

import { expect } from "@playwright/test";
import { openPuzzle, revealSections, test } from "./helpers";
import { leaderboard, submitSolution } from "./leaderboard.helpers";
import { readRoom } from "./room.helpers";
import { RANDOM } from "./strategies";

const SLOW_RANDOM = `${RANDOM}
original_enter = enter
turns = 0
def enter() -> bool:
  global turns
  turns += 1
  return original_enter() if turns % 3 == 0 else False`;

test("rename and deletion persist and do not expose owner controls to another player", async ({ page, browser, baseURL, viewport, server }) => {
	test.setTimeout(240_000);
	await submitSolution(page, "Original Player", RANDOM);
	const owner = page.locator("label").filter({
		has: page.getByAltText("Your leaderboard entry"),
	});
	await owner.getByRole("textbox").fill("Renamed Player");
	await page.getByRole("heading", { name: "Solution zoo", exact: true })
		.click();
	await expect.poll(async () =>
		(await readRoom(page)).editors.get("uniform-random-optimization")
			?.leaderboardSubmission?.data?.name
	).toBe("Renamed Player");
	await page.reload();
	await expect(owner.getByRole("textbox")).toHaveValue("Renamed Player");
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const visitor = await context.newPage();
		await openPuzzle(visitor);
		await revealSections(visitor);
		await visitor.locator("#uniform-random-optimization + div").getByRole(
			"button",
			{ name: "Spoil solution", exact: true },
		).click();
		await visitor.getByRole("dialog").getByRole("button", {
			name: "Spoil it",
			exact: true,
		}).click();
		await expect(leaderboard(visitor)).toContainText("Renamed Player");
		await expect(visitor.getByAltText("Your leaderboard entry")).toHaveCount(0);
		await expect(leaderboard(visitor).locator("input")).toHaveCount(1);
		await owner.getByRole("button").click();
		await expect.soft(page.getByAltText("Your leaderboard entry")).toHaveCount(
			0,
		);
		await page.reload();
		await expect(page.getByAltText("Your leaderboard entry")).toHaveCount(0);
		await server.restart();
		await visitor.reload();
		await expect(leaderboard(visitor)).not.toContainText("Renamed Player");
	} finally {
		await context.close();
	}
});

test("the judge ranks real submissions by score and removes deleted rows from totals", async ({ page, browser, baseURL, viewport }) => {
	test.setTimeout(300_000);
	await submitSolution(page, "Fast Player", RANDOM);
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const other = await context.newPage();
		await submitSolution(other, "Slow Player", SLOW_RANDOM);
		const root = leaderboard(other);
		await expect(root).toContainText("of 2");
		const cells = root.locator(".content-center");
		await expect(cells).toHaveCount(14);
		await expect(cells.nth(0)).toHaveText("1");
		await expect(cells.nth(1)).toContainText("Fast Player");
		await expect(cells.nth(7)).toHaveText("2");
		const fastScore = Number(
			(await cells.nth(2).innerText()).replaceAll(",", ""),
		);
		const slowScore = Number(
			(await cells.nth(9).innerText()).replaceAll(",", ""),
		);
		expect(fastScore).toBeGreaterThan(0);
		expect(slowScore).toBeGreaterThan(fastScore);
		await other.locator("label").filter({
			has: other.getByAltText("Your leaderboard entry"),
		}).getByRole("button").click();
		await expect(
			root.getByRole("heading", { name: "Submit solution", exact: true }),
		).toBeVisible();
		await other.reload();
		await expect(root).toContainText("of 1");
		await expect(cells).toHaveCount(7);
		await expect(root).not.toContainText("Slow Player");
	} finally {
		await context.close();
	}
});

import { expect, type Page } from "@playwright/test";
import {
	editor,
	enterCode,
	expectAccepted,
	openPuzzle,
	revealSections,
	runButton,
} from "./helpers";

export async function submitSolution(page: Page, name: string, code: string) {
	await openPuzzle(page);
	await revealSections(page);
	await enterCode(page, "uniform-random-optimization", code);
	const root = editor(page, "uniform-random-optimization");
	await runButton(root).click();
	await expectAccepted(root);
	const form = page.locator("form").filter({
		has: page.getByRole("heading", { name: "Submit solution", exact: true }),
	});
	await form.getByRole("textbox").fill(name);
	await form.getByRole("button", { name: "Submit", exact: true }).click();
	await expect(page.getByAltText("Your leaderboard entry")).toBeVisible({
		timeout: 45_000,
	});
}

export function leaderboard(page: Page) {
	return page.locator("div.border").filter({
		has: page.getByRole("heading", { name: "Solution zoo", exact: true }),
	}).last();
}

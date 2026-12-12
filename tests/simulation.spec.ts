import { expect } from "@playwright/test";
import { openPuzzle, revealSections, test } from "./helpers";

test("simulation starts, pauses, changes fit, and closes", async ({ page }) => {
	await openPuzzle(page);
	await revealSections(page);
	const heading = page.getByRole("heading", {
		name: "Simulation",
		exact: true,
		includeHidden: true,
	});
	const root = page.locator("div.border").filter({ has: heading }).last();
	const controls = root.locator("button").filter({ has: page.locator("svg") });
	await controls.nth(0).click();
	await expect(root).toContainText(/Step \d+/);
	await controls.nth(2).click();
	await controls.nth(1).click();
	await controls.nth(3).click();
	await expect(controls.nth(0)).toBeEnabled();
	await root.getByRole("button", { name: "Quadratic fit", exact: true })
		.click();
	await root.getByRole("button", { name: "Formula", exact: true }).click();
	await controls.nth(3).click();
	await expect(root).not.toContainText(/Step \d+/);
});

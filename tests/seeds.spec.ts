import { expect } from "@playwright/test";
import {
	editor,
	editorButtons,
	enterCode,
	openPuzzle,
	runButton,
	test,
} from "./helpers";
import { BASIC } from "./strategies";

test("Use seed reproduces a later failing trial and survives refresh", async ({ page }) => {
	await openPuzzle(page);
	await enterCode(
		page,
		"first-strategy",
		`${BASIC}
original_enter = enter
def enter():
  return True if n == 20 else original_enter()`,
	);
	const root = editor(page, "first-strategy");
	const initialSeed = "12344";
	await root.locator("input[name=seed]").fill(initialSeed);
	await root.locator("h2").click();
	await runButton(root).click();
	const alert = root.getByRole("alert").filter({ hasText: "Runner error" });
	await expect(alert).toContainText(
		"One or more prisoners have not been visited",
		{ timeout: 60_000 },
	);
	const useSeed = alert.getByRole("button", { name: "Use seed", exact: true });
	await expect(useSeed).toBeVisible();
	const match = /Seed:\s*(\d+)/.exec(await alert.innerText());
	expect(match).not.toBeNull();
	const seed = match![1]!;
	expect(seed).not.toBe(initialSeed);
	await useSeed.click();
	await expect(root.locator("input[name=seed]")).toHaveValue(seed);
	await editorButtons(root).nth(2).click();
	await expect(editorButtons(root).nth(2)).toBeDisabled();
	await expect(alert).not.toBeVisible();
	await runButton(root).click();
	await expect(alert).toBeVisible();
	await expect(alert).toContainText(
		"One or more prisoners have not been visited",
	);
	await expect(root.locator("input[name=seed]")).toHaveValue(seed);
	await expect(useSeed).not.toBeVisible();
	await expect(root.getByText("ACCEPTED", { exact: true })).not.toBeVisible();
	await page.reload();
	await expect(root.locator("input[name=seed]")).toHaveValue(seed);
});

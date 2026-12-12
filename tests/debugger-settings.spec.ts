import { ROOM_STATE } from "@/shared/api";
import { expect } from "@playwright/test";
import {
	editor,
	editorButtons,
	enterCode,
	openPuzzle,
	runButton,
	test,
} from "./helpers";
import { exportRoom, importRoom } from "./room.helpers";

test("caught exception settings control pauses and survive room import", async ({ page }) => {
	await openPuzzle(page);
	await enterCode(
		page,
		"first-strategy",
		`def enter():
  try:
    raise ValueError('caught-by-strategy')
  except ValueError:
    return True`,
	);
	const root = editor(page, "first-strategy");
	await runButton(root).click();
	await expect(root).toContainText(
		"One or more prisoners have not been visited",
	);
	await expect(root.getByText("ValueError raised", { exact: false })).not
		.toBeVisible();
	await editorButtons(root).nth(2).click();
	const state = ROOM_STATE.parse(JSON.parse(await exportRoom(page)) as unknown);
	const previous = state.editors.get("first-strategy")!;
	const editors = new Map(state.editors).set("first-strategy", {
		...previous,
		stopSettings: { ...previous.stopSettings, allExceptions: true },
	});
	const oldCode = await page.locator("input[readonly]").inputValue();
	await importRoom(
		page,
		JSON.stringify(ROOM_STATE.encode({ ...state, editors })),
	);
	await expect(page.locator("input[readonly]")).not.toHaveValue(oldCode);
	await runButton(root).click();
	await expect(root.getByText("ValueError raised", { exact: false }))
		.toBeVisible();
	await expect(root).toContainText("caught-by-strategy");
	await editorButtons(root).nth(2).click();
	await page.reload();
	await runButton(root).click();
	await expect(root.getByText("ValueError raised", { exact: false }))
		.toBeVisible();
});

test("disabling uncaught exception pauses reports the error and finishes", async ({ page }) => {
	await openPuzzle(page);
	await enterCode(
		page,
		"first-strategy",
		"def enter():\n  raise ValueError('uncaught-without-pause')",
	);
	const state = ROOM_STATE.parse(JSON.parse(await exportRoom(page)) as unknown);
	const previous = state.editors.get("first-strategy")!;
	const editors = new Map(state.editors).set("first-strategy", {
		...previous,
		stopSettings: { ...previous.stopSettings, unhandledExceptions: false },
	});
	const oldCode = await page.locator("input[readonly]").inputValue();
	await importRoom(
		page,
		JSON.stringify(ROOM_STATE.encode({ ...state, editors })),
	);
	await expect(page.locator("input[readonly]")).not.toHaveValue(oldCode);
	const root = editor(page, "first-strategy");
	await runButton(root).click();
	await expect(root).toContainText("Finished");
	await expect(root.getByRole("alert")).toContainText("uncaught-without-pause");
	await expect(root.getByText("ValueError raised", { exact: false })).not
		.toBeVisible();
	await expect(root.getByText("ACCEPTED", { exact: true })).not.toBeVisible();
});

test("frame selection changes locals and evaluation recovers after an invalid expression", async ({ page }) => {
	await openPuzzle(page);
	await enterCode(
		page,
		"first-strategy",
		`def inner():
  inner_only = 73
  raise ValueError('nested-debugger')
def enter():
  outer_only = 91
  return inner()`,
	);
	const root = editor(page, "first-strategy");
	await runButton(root).click();
	await expect(root.getByText("ValueError raised", { exact: false }))
		.toBeVisible();
	const variables = root.getByText("Local variables", { exact: true }).locator(
		"..",
	);
	await expect(variables).toContainText("inner_only");
	await root.getByRole("button", { name: /^enter \(line/ }).click();
	await expect(variables).toContainText("outer_only");
	await expect(variables).not.toContainText("inner_only");
	await root.getByRole("button", { name: /^inner \(line/ }).click();
	await expect(variables).toContainText("inner_only");
	const expression = root.locator("input[name=expression]");
	await expression.fill("missing_debugger_value");
	await expression.press("Enter");
	await expect(root.locator("fieldset")).toContainText("NameError");
	await expression.fill("6 * 7");
	await expression.press("Enter");
	await expect(root.locator("fieldset")).toContainText("42");
	await expect(expression).toBeEnabled();
});

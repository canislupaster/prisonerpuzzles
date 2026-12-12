import { expect } from "@playwright/test";
import {
	editor,
	enterCode,
	expectAccepted,
	openPuzzle,
	revealSections,
	runButton,
	test,
} from "./helpers";
import {
	ADVERSARY,
	RANDOM,
	TRISTATE,
	UNIFORM,
	UNKNOWN_START,
} from "./strategies";

for (
	const [id, code] of [
		["random-start", UNKNOWN_START],
		["uniformity-small", UNIFORM],
		["uniformity-tri-switch", TRISTATE],
		["uniform-random-optimization", RANDOM],
		["impossible", ADVERSARY],
	]
) {
	test(`accepts a correct strategy in ${id}`, async ({ page }) => {
		test.setTimeout(180_000);
		await openPuzzle(page);
		await revealSections(page);
		await enterCode(page, id!, code!);
		const root = editor(page, id!);
		await runButton(root).click();
		await expectAccepted(root);
		await expect(root.getByText("Finished", { exact: false })).toBeVisible();
	});
}

for (
	const id of [
		"random-start",
		"uniformity-small",
		"uniformity-tri-switch",
		"uniform-random-optimization",
	]
) {
	test(`rejects premature success in ${id}`, async ({ page }) => {
		await openPuzzle(page);
		await revealSections(page);
		await enterCode(page, id, "def enter():\n  return True");
		const root = editor(page, id);
		await runButton(root).click();
		await expect(root).toContainText(
			"One or more prisoners have not been visited",
		);
		await expect(root.getByText("ACCEPTED", { exact: true })).not.toBeVisible();
	});
}

test("rejects an out-of-range three-state switch value", async ({ page }) => {
	await openPuzzle(page);
	await revealSections(page);
	await enterCode(
		page,
		"uniformity-tri-switch",
		"def enter():\n  global state\n  state = 3\n  return False",
	);
	const root = editor(page, "uniformity-tri-switch");
	await runButton(root).click();
	await expect(root).toContainText("Invalid returned state");
	await expect(root.getByText("ACCEPTED", { exact: true })).not.toBeVisible();
});

for (
	const [name, code, message] of [[
		"premature success",
		"def enter():\n  return True",
		"One or more prisoners have not been visited",
	], [
		"wrong return type",
		"def enter():\n  return 1",
		"Returned value is not a boolean",
	], [
		"wrong switch state",
		"def enter():\n  global state\n  state = 99\n  return False",
		"Invalid returned state",
	]]
) {
	test(`rejects ${name}`, async ({ page }) => {
		await openPuzzle(page);
		await enterCode(page, "first-strategy", code!);
		await runButton(editor(page, "first-strategy")).click();
		await expect(editor(page, "first-strategy")).toContainText(message!, {
			timeout: 30_000,
		});
		await expect(editor(page, "first-strategy").getByText("ACCEPTED")).not
			.toBeVisible();
	});
}

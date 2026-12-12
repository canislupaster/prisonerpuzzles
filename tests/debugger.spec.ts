import { ROOM_STATE } from "@/shared/api";
import { expect } from "@playwright/test";
import {
	editor,
	editorButtons,
	enterCode,
	expectAccepted,
	openPuzzle,
	runButton,
	test,
} from "./helpers";
import { exportRoom } from "./room.helpers";
import { BASIC } from "./strategies";

test("runtime exceptions pause, expose values, and allow a clean rerun", async ({ page }) => {
	test.setTimeout(120_000);
	await openPuzzle(page);
	const root = editor(page, "first-strategy");
	await enterCode(
		page,
		"first-strategy",
		"def enter():\n  local_value = 42\n  raise ValueError('e2e failure')",
	);
	await runButton(root).click();
	await expect(root.getByText("ValueError raised", { exact: false }))
		.toBeVisible();
	await expect(root).toContainText("e2e failure");
	const expression = root.locator("input[name=\"expression\"]");
	await expression.fill("local_value + 1");
	await expression.press("Enter");
	await expect(root).toContainText("43");
	await editorButtons(root).nth(2).click();
	await enterCode(page, "first-strategy", BASIC);
	await runButton(root).click();
	await expectAccepted(root);
});

test("a breakpoint pauses execution and stepping advances it", async ({ page }) => {
	await openPuzzle(page);
	await enterCode(page, "first-strategy", BASIC);
	const root = editor(page, "first-strategy");
	await root.locator(".cm-content").press("ControlOrMeta+End");
	const line = root.locator(".cm-line").filter({ hasText: /^count = 1$/ });
	await line.scrollIntoViewIfNeeded();
	const position = await line.boundingBox();
	const gutter = await root.locator(".cm-gutter-breakpoints").boundingBox();
	if (!position || !gutter) {
		throw new Error("Missing code line or breakpoint gutter");
	}
	await page.mouse.click(gutter.x+gutter.width/2, position.y+position.height/2);
	await expect(root.locator(".cm-gutter-breakpoint-on")).toHaveCount(1);
	await expect.poll(async () => {
		const room = ROOM_STATE.parse(
			JSON.parse(await exportRoom(page)) as unknown,
		);
		return room.editors.get("first-strategy")?.stopSettings.lines.size;
	}).toBe(1);
	await page.reload();
	await root.locator(".cm-content").scrollIntoViewIfNeeded();
	await expect(root.locator(".cm-gutter-breakpoint-on")).toHaveCount(1);
	await runButton(root).click();
	await expect(root).toContainText("Breakpoint hit");
	await expect(root).toContainText("variables");
	const stoppedLine = await root.locator(".cm-line-stopped").innerText();
	await editorButtons(root).nth(1).click();
	await expect(root.locator(".cm-line-stopped")).not.toHaveText(stoppedLine);
	await expect(root).toContainText(/Paused|Breakpoint hit/);
	await root.locator(".cm-gutter-breakpoint-on").click();
	await runButton(root).click();
	await expectAccepted(root);
});

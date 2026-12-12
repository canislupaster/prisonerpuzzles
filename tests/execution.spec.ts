import { expect } from "@playwright/test";
import {
	editor,
	editorButtons,
	enterCode,
	expectAccepted,
	joinPeer,
	openPuzzle,
	replaceCode,
	runAndExpectAccepted,
	runButton,
	test,
} from "./helpers";
import { readRoom } from "./room.helpers";
import { BASIC } from "./strategies";

test("a peer can run its latest code and both players receive output and acceptance", async ({ page, browser, baseURL, viewport }) => {
	test.setTimeout(180_000);
	await openPuzzle(page);
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await context.newPage();
		await joinPeer(page, peer);
		await enterCode(
			peer,
			"first-strategy",
			`print('shared-python-output')\n${BASIC}`,
		);
		await runButton(editor(peer, "first-strategy")).click();
		await expect(editor(page, "first-strategy")).toContainText(
			"shared-python-output",
		);
		await expectAccepted(editor(page, "first-strategy"));
		await expectAccepted(editor(peer, "first-strategy"));
		for (const player of [page, peer]) {
			await expect(editor(player, "first-strategy").locator("fieldset"))
				.toContainText("shared-python-output");
		}
	} finally {
		await context.close();
	}
});

test("pause, resume, stop, and rerun use the real Python worker", async ({ page }) => {
	test.setTimeout(180_000);
	await openPuzzle(page);
	await enterCode(page, "first-strategy", BASIC);
	const root = editor(page, "first-strategy");
	const toolbar = editorButtons(root);
	const speed = toolbar.nth(3);
	await speed.click();
	await expect(speed.locator(".lucide-snail")).toBeVisible();
	await runButton(root).click();
	await expect(toolbar.nth(2)).toBeEnabled();
	await toolbar.nth(2).click();
	await expect(root).toContainText("Paused");
	await expect(root.locator("input[name=expression]")).toBeEnabled();
	await speed.click();
	await expect(speed.locator(".lucide-rabbit")).toBeVisible();
	await runAndExpectAccepted(page, "first-strategy");
	await toolbar.nth(2).click();
	await enterCode(page, "first-strategy", "# editable-after-stop");
	await runAndExpectAccepted(page, "first-strategy");
});

test("slow mode streams line counts without clearing trial progress and can be disabled mid-run", async ({ page }) => {
	await openPuzzle(page);
	await replaceCode(
		page,
		"first-strategy",
		"def enter():\n  total = 0\n  for i in range(100000):\n    total += i\n  return True",
	);
	const root = editor(page, "first-strategy");
	const speed = editorButtons(root).nth(3);
	await speed.click();
	await expect(speed.locator(".lucide-snail")).toBeVisible();
	await runButton(root).click();

	await expect.poll(async () => {
		const run = (await readRoom(page)).editors.get("first-strategy")?.runState;
		return {
			progress: run?.progress,
			stopped: run?.stopped,
			tracedLoop: [...(run?.lineStats?.values() ?? [])].some(count =>
				count > 100
			),
		};
	}).toEqual({ progress: .02, stopped: null, tracedLoop: true });

	await speed.click();
	await expect(speed.locator(".lucide-rabbit")).toBeVisible();
	await expect(root).toContainText("Finished");
	await expect(root.getByRole("alert")).toContainText(
		"One or more prisoners have not been visited",
	);
});

for (
	const [name, code, message] of [[
		"syntax error",
		"def enter(:\n  return False",
		"SyntaxError",
	], ["execution limit", "def enter():\n  while True:\n    pass", "limit"]]
) {
	test(`reports ${name} and can run again after stopping`, async ({ page }) => {
		test.setTimeout(180_000);
		await openPuzzle(page);
		const root = editor(page, "first-strategy");
		await enterCode(page, "first-strategy", code!);
		await runButton(root).click();
		await expect(root).toContainText(new RegExp(message!, "i"), {
			timeout: 60_000,
		});
		if (name == "syntax error") {
			await expect(root.getByRole("alert")).toContainText(/line \d+/i);
			await expect(root.getByRole("alert")).toContainText("def enter(:");
		}
		await editorButtons(root).nth(2).click();
		await replaceCode(page, "first-strategy", BASIC);
		await runButton(root).click();
		await expectAccepted(root);
	});
}

test("invalid Python can be replaced with a working strategy", async ({ page }) => {
	test.setTimeout(180_000);
	await openPuzzle(page);
	const root = editor(page, "first-strategy");
	await enterCode(page, "first-strategy", "def enter(:\n  return False");
	await runButton(root).click();
	await expect(root).toContainText("Finished");
	await editorButtons(root).nth(2).click();
	await replaceCode(page, "first-strategy", BASIC);
	await runAndExpectAccepted(page, "first-strategy");
});

import { expect, type Page } from "@playwright/test";
import {
	editor,
	enterCode,
	joinPeer,
	openPuzzle,
	replaceCode,
	revealSections,
	runAndExpectAccepted,
	test,
} from "./helpers";
import { BASIC } from "./strategies";

async function analyticsCalls(page: Page) {
	return page.evaluate(() => {
		const { dataLayer } = window as typeof window & {
			dataLayer?: ArrayLike<unknown>[];
		};
		return (dataLayer ?? []).map(call => Array.from(call));
	});
}

async function analyticsEvents(page: Page) {
	return (await analyticsCalls(page)).filter(call => call[0] == "event");
}

test.beforeEach(async ({ context }) => {
	await context.route(
		/^https:\/\/([\w-]+\.)?(googletagmanager|google-analytics)\.com\//,
		route => route.fulfill({ contentType: "application/javascript", body: "" }),
	);
});

test.describe("analytics initialization", () => {
	test.use({ clientMode: "built" });

	test("queues initialization once and preserves existing calls", async ({ page }) => {
		test.setTimeout(300_000);
		await page.addInitScript(() => {
			const target = window as typeof window & { dataLayer: unknown[] };
			target.dataLayer = [["existing-call"]];
		});
		const started = Date.now();
		await page.goto("/");
		await expect.poll(() => analyticsCalls(page)).toEqual([["existing-call"], [
			"js",
			expect.any(Date),
		], ["config", "G-E2ETEST1234"]]);
		const initialized = (await analyticsCalls(page))[1]![1] as Date;
		expect(initialized.getTime()).toBeGreaterThanOrEqual(started);
		expect(initialized.getTime()).toBeLessThanOrEqual(Date.now());
		expect(
			await page.evaluate(() => {
				const { dataLayer } = window as typeof window & {
					dataLayer: unknown[];
				};
				return dataLayer.slice(1).map(call =>
					Object.prototype.toString.call(call)
				);
			}),
		).toEqual(["[object Arguments]", "[object Arguments]"]);
		await page.getByRole("link", { name: /A 1-bit communication puzzle/ })
			.click();
		await expect(editor(page, "first-strategy").locator(".cm-content"))
			.toBeVisible();
		await page.getByRole("link", { name: "All puzzles" }).click();
		await expect(page.getByAltText("Prisoner puzzles", { exact: true }))
			.toBeVisible();
		expect(await analyticsCalls(page)).toHaveLength(3);
	});
});

test("tracks only the first local edit in each editor", async ({ page, browser, baseURL, viewport }) => {
	await openPuzzle(page);
	expect(await analyticsEvents(page)).toEqual([]);
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await context.newPage();
		await joinPeer(page, peer);
		await expect.poll(() => analyticsEvents(peer)).toEqual([[
			"event",
			"join_group",
			{},
		]]);
		const content = editor(page, "first-strategy").locator(".cm-content");
		await content.click();
		await content.press("ArrowDown");
		expect(await analyticsEvents(page)).toEqual([]);
		await enterCode(page, "first-strategy", "# first-local-edit");
		await enterCode(page, "first-strategy", "# second-local-edit");
		await expect(editor(peer, "first-strategy")).toContainText(
			"# second-local-edit",
		);
		expect(await analyticsEvents(peer)).toEqual([["event", "join_group", {}]]);
		await enterCode(peer, "first-strategy", "# peer-local-edit");
		await expect(editor(page, "first-strategy")).toContainText(
			"# peer-local-edit",
		);
		await enterCode(page, "random-start", "# another-editor");
		expect(await analyticsEvents(page)).toEqual([["event", "level_start", {
			level_name: "first-strategy",
		}], ["event", "level_start", { level_name: "random-start" }]]);
		expect(await analyticsEvents(peer)).toEqual([["event", "join_group", {}], [
			"event",
			"level_start",
			{ level_name: "first-strategy" },
		]]);
	} finally {
		await context.close();
	}
});

test("tracks successful room joins but not failed joins or room creation", async ({ page, browser, baseURL, viewport }) => {
	await openPuzzle(page);
	await page.locator("input[name=\"code\"]").fill("room-that-does-not-exist");
	await page.getByRole("button", { name: "Join", exact: true }).click();
	await expect(page.getByText("Room not found!", { exact: true }))
		.toBeVisible();
	expect(await analyticsEvents(page)).toEqual([]);
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await context.newPage();
		await openPuzzle(peer);
		const code = await peer.locator("input[readonly]").inputValue();
		await page.locator("input[name=\"code\"]").fill(code);
		await page.getByRole("button", { name: "Join", exact: true }).click();
		await expect(page.locator("input[readonly]")).toHaveValue(code);
		await expect.poll(() => analyticsEvents(page)).toEqual([[
			"event",
			"join_group",
			{},
		]]);
		expect(await analyticsEvents(peer)).toEqual([]);
		await page.reload();
		await expect(page.locator("input[readonly]")).toHaveValue(code);
		await expect.poll(() => analyticsEvents(page)).toEqual([[
			"event",
			"join_group",
			{},
		]]);
	} finally {
		await context.close();
	}
});

test("tracks every run and records success only on the first acceptance", async ({ page }) => {
	test.setTimeout(180_000);
	await openPuzzle(page);
	const root = editor(page, "first-strategy");
	const play = root.locator("button:has(.lucide-play)");
	const stop = root.locator("button:has(.lucide-ban)");
	await enterCode(page, "first-strategy", "def enter():\n  return True");
	await play.click();
	await expect(root).toContainText(
		"One or more prisoners have not been visited",
	);
	const firstEdit = ["event", "level_start", { level_name: "first-strategy" }];
	const run = ["event", "level_start", { level_name: "run-switch-starts-off" }];
	expect(await analyticsEvents(page)).toEqual([firstEdit, run]);
	await stop.click();
	await replaceCode(page, "first-strategy", BASIC);
	await runAndExpectAccepted(page, "first-strategy");
	const success = ["event", "level_end", {
		level_name: "first-strategy",
		success: true,
	}];
	expect(await analyticsEvents(page)).toEqual([firstEdit, run, run, success]);
	await stop.click();
	await runAndExpectAccepted(page, "first-strategy");
	expect(await analyticsEvents(page)).toEqual([
		firstEdit,
		run,
		run,
		success,
		run,
	]);
});

test("tracks hint reveals without tracking tab changes or restored hints", async ({ page }) => {
	await openPuzzle(page);
	const hints = page.getByRole("heading", { name: "Hints", exact: true })
		.first().locator("..").locator("..");
	await hints.getByRole("button", { name: "Show hint", exact: true }).first()
		.click();
	await hints.getByRole("button", { name: "#2", exact: true }).click();
	await hints.getByRole("button", { name: "Show hint", exact: true }).first()
		.click();
	await hints.getByRole("button", { name: "#1", exact: true }).click();
	await expect(
		hints.getByText("The prisoners can meet beforehand. How can this help?", {
			exact: true,
		}),
	).toBeVisible();
	expect(await analyticsEvents(page)).toEqual([["event", "select_content", {
		content_type: "hint",
		content_id: "first-hint-set-0",
	}], ["event", "select_content", {
		content_type: "hint",
		content_id: "first-hint-set-1",
	}]]);
	await page.reload();
	await expect(hints.getByRole("button", { name: "#3", exact: true }))
		.toBeEnabled();
	expect(
		(await analyticsEvents(page)).filter(call => call[1] == "select_content"),
	).toEqual([]);
});

test("tracks giving up only after confirmation and only once", async ({ page }) => {
	await openPuzzle(page);
	const spoil = page.getByRole("button", {
		name: "Spoil solution",
		exact: true,
	}).first();
	await spoil.click();
	expect(await analyticsEvents(page)).toEqual([]);
	await page.getByRole("dialog").getByRole("button", { name: "Cancel" })
		.click();
	expect(await analyticsEvents(page)).toEqual([]);
	await spoil.click();
	await page.getByRole("dialog").getByRole("button", { name: "Spoil it" })
		.click();
	await expect(editor(page, "first-strategy-solution")).toBeVisible();
	const skipped = ["event", "level_end", {
		level_name: "first-strategy",
		success: false,
	}];
	expect(await analyticsEvents(page)).toEqual([skipped]);
	await page.getByRole("button", { name: "Hide solution", exact: true }).first()
		.click();
	await page.getByRole("button", { name: "View my solution", exact: true })
		.first().click();
	await expect(editor(page, "first-strategy-solution")).toBeVisible();
	expect(await analyticsEvents(page)).toEqual([skipped]);
	await page.reload();
	await expect(editor(page, "first-strategy-solution")).toBeVisible();
	expect((await analyticsEvents(page)).filter(call => call[1] == "level_end"))
		.toEqual([]);
});

test("tracks spoiler reveals without replaying restored progress", async ({ page }) => {
	await openPuzzle(page);
	await revealSections(page);
	expect(await analyticsEvents(page)).toEqual([["event", "select_content", {
		content_type: "spoiler",
		content_id: "show-uniformity",
	}], ["event", "select_content", {
		content_type: "spoiler",
		content_id: "show-optimization",
	}], ["event", "select_content", {
		content_type: "spoiler",
		content_id: "show-impossible-challenge",
	}]]);
	await page.reload();
	await expect(
		editor(page, "uniform-random-optimization").locator(".cm-content"),
	).toBeVisible();
	expect(
		(await analyticsEvents(page)).filter(call => call[1] == "select_content"),
	).toEqual([]);
});

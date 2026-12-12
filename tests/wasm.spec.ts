import { expect } from "@playwright/test";
import {
	editor,
	enterCode,
	expectAccepted,
	openPuzzle,
	runButton,
	test,
} from "./helpers";
import { BASIC } from "./strategies";

test("cached worker modules keep cross-origin isolation headers", async ({ page, request }) => {
	await page.goto("/");
	const url = "/src/zod-config.ts";
	const first = await request.get(url);
	expect(first.status()).toBe(200);
	const etag = first.headers()["etag"];
	expect(etag).toBeTruthy();
	const cached = await request.get(url, {
		headers: { "If-None-Match": etag! },
	});
	expect(cached.status()).toBe(304);
	for (const response of [first, cached]) {
		expect(response.headers()["cross-origin-opener-policy"]).toBe(
			"same-origin",
		);
		expect(response.headers()["cross-origin-embedder-policy"]).toBe(
			"require-corp",
		);
	}
});

test("Vite serves the actual Python WASM runner", async ({ page }) => {
	test.setTimeout(180_000);
	await openPuzzle(page);
	await enterCode(page, "first-strategy", BASIC);
	const root = editor(page, "first-strategy");
	await runButton(root).click();
	await expectAccepted(root);
	await expect(root).toContainText("Finished");
	await expect(root).toContainText("n=20");
});

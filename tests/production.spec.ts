import { expect, type Page } from "@playwright/test";
import {
	editor,
	enterCode,
	expectAccepted,
	joinPeer,
	openPuzzle,
	runButton,
	test,
} from "./helpers";
import { BASIC } from "./strategies";

test.use({ clientMode: "built" });

test("built assets support shared editing and Python under the server CSP", async ({ page, browser, baseURL, viewport, request }) => {
	test.setTimeout(300_000);
	const errors: string[] = [];
	const failedAssets: string[] = [];
	function watchPage(player: Page) {
		player.on("pageerror", error => errors.push(error.message));
		player.on("console", message => {
			if (
				message.type() == "error"
				&& /Content Security Policy|WebAssembly|SharedArrayBuffer/.test(
					message.text(),
				)
			) errors.push(message.text());
		});
		player.on("response", response => {
			if (response.url().startsWith(baseURL!) && response.status() >= 400) {
				failedAssets.push(response.url());
			}
		});
		player.on("requestfailed", request => {
			if (
				request.url().startsWith(baseURL!) || request.url().startsWith("file:")
			) failedAssets.push(request.url());
		});
	}
	watchPage(page);
	const response = await request.get("/switch");
	expect(response.headers()["content-security-policy"]).toContain(
		"'wasm-unsafe-eval'",
	);
	expect(response.headers()["cross-origin-opener-policy"]).toBe("same-origin");
	expect(response.headers()["cross-origin-embedder-policy"]).toBe(
		"require-corp",
	);
	expect(await response.text()).toContain("/assets/");
	await openPuzzle(page);
	expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
	const context = await browser.newContext({ baseURL, viewport });
	try {
		const peer = await context.newPage();
		watchPage(peer);
		await joinPeer(page, peer);
		await enterCode(page, "first-strategy", BASIC);
		await expect(editor(peer, "first-strategy")).toContainText("count >= n");
		await runButton(editor(peer, "first-strategy")).click();
		await expectAccepted(editor(page, "first-strategy"));
		await expectAccepted(editor(peer, "first-strategy"));
		expect(errors).toEqual([]);
		expect(failedAssets).toEqual([]);
	} finally {
		await context.close();
	}
});

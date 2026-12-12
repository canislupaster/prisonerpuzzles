import { expect } from "@playwright/test";
import { test } from "./helpers";

test.use({ clientMode: "built", javaScriptEnabled: false });

test("public pages expose crawlable metadata and real 404 responses", async ({ page, request }) => {
	const origin = "http://localhost:8787";
	for (const path of ["/", "/switch", "/switch/", "/switch?room=example"]) {
		const response = await page.goto(path);
		expect(response?.status()).toBe(200);
		const canonical = `${origin}${path === "/" ? "/" : "/switch"}`;
		await expect(page.locator("link[rel=\"canonical\"]")).toHaveAttribute(
			"href",
			canonical,
		);
		await expect(page.locator("meta[name=\"robots\"]")).toHaveAttribute(
			"content",
			"index,follow",
		);
		await expect(page.locator("meta[property=\"og:url\"]")).toHaveAttribute(
			"content",
			canonical,
		);
		await expect(page.locator("link[rel=\"preload\"][as=\"image\"]"))
			.toHaveCount(0);
	}
	const imageUrl = await page.locator("meta[property=\"og:image\"]")
		.getAttribute("content");
	expect(imageUrl).toMatch(/^http:\/\/localhost:8787\/assets\/og-.*\.png$/);
	const image = await request.get(new URL(imageUrl!).pathname);
	expect(image.status()).toBe(200);
	expect(image.headers()["content-type"]).toBe("image/png");
	const imageBytes = await image.body();
	expect(imageBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
	for (
		const [property, value] of [["width", "800"], ["height", "420"]] as const
	) {
		await expect(page.locator(`meta[property="og:image:${property}"]`))
			.toHaveAttribute("content", value);
	}
	await expect(page.locator("meta[property=\"og:image:alt\"]")).toHaveAttribute(
		"content",
		"Prisoner puzzles logo",
	);
	const sitemap = await request.get("/sitemap.xml");
	expect(sitemap.status()).toBe(200);
	const locations = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)]
		.map(match => match[1]);
	expect(locations).toEqual([`${origin}/`, `${origin}/switch`]);
	for (
		const path of [
			"/404",
			"/404/",
			"/404/index.html",
			"/missing",
			"/switch-extra",
			"/switch/missing",
			"/assets/missing.png",
		]
	) {
		const response = await page.goto(path);
		expect(response?.status(), path).toBe(404);
		await expect(page).toHaveTitle("Not found | Prisoner puzzles");
		await expect(page.locator("meta[name=\"robots\"]")).toHaveAttribute(
			"content",
			"noindex,nofollow",
		);
		await expect(page.locator("link[rel=\"canonical\"]")).toHaveCount(0);
	}
});

import { expect } from "@playwright/test";
import { editor, enterCode, openPuzzle, test } from "./helpers";

for (const width of [360, 1024, 1536]) {
	test(`editor expansion preserves code and respects the ${width}px viewport`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await openPuzzle(page);
		await enterCode(page, "first-strategy", "# expansion-preserves-this");
		const root = editor(page, "first-strategy");
		const expand = root.locator("button:has(.lucide-maximize-2)");
		if (width == 360) {
			await expect(expand).toBeHidden();
			await expect(root.locator("button:has(.lucide-minimize-2)")).toBeHidden();
			return;
		}
		const original = await root.boundingBox();
		if (!original) throw new Error("Missing editor bounds");
		await expand.click();
		const collapse = root.locator("button:has(.lucide-minimize-2)");
		await expect(collapse).toBeVisible();
		await expect.poll(async () => ((await root.boundingBox())?.width ?? 0))
			.toBeGreaterThan(original.width+20);
		await expect(root.locator(".cm-content")).toContainText(
			"expansion-preserves-this",
		);
		await page.reload();
		await expect(collapse).toBeVisible();
		await collapse.click();
		await expect(expand).toBeVisible();
		await expect.poll(async () =>
			Math.abs(((await root.boundingBox())?.width ?? 0)-original.width)
		).toBeLessThan(2);
		await expect(root.locator(".cm-content")).toContainText(
			"expansion-preserves-this",
		);
	});
}

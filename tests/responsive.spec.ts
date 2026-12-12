import { expect } from "@playwright/test";
import { editor, openPuzzle, revealSections, test } from "./helpers";

const VIEWPORT_WIDTHS = [360, 1024, 1536] as const;

for (const width of VIEWPORT_WIDTHS) {
	test(
		`pages and room controls fit a ${width}px viewport`,
		async ({ page }, info) => {
			await page.setViewportSize({ width, height: 900 });
			async function capture(name: string) {
				await page.evaluate(() => document.fonts.ready);
				const path = info.outputPath(`${name}-${width}.png`);
				await page.screenshot({ path, animations: "disabled" });
				await info.attach(name, { path, contentType: "image/png" });
				expect.soft(
					await page.evaluate(() => ({
						content: document.documentElement.scrollWidth,
						viewport: document.documentElement.clientWidth,
					})),
					`${name} should not scroll horizontally`,
				).toEqual({ content: width, viewport: width });
			}

			await page.goto("/");
			await expect(page.getByAltText("Prisoner puzzles", { exact: true }))
				.toBeVisible();
			await capture("home");

			await openPuzzle(page);
			await capture("puzzle");
			expect.soft(
				await page.getByRole("heading", { level: 1 }).evaluate(heading =>
					heading.scrollWidth <= heading.clientWidth
				),
				"the puzzle title should fit its column",
			).toBe(true);
			const importButton = await page.getByRole("button", {
				name: "Import",
				exact: true,
			}).boundingBox();
			expect.soft(importButton).not.toBeNull();
			if (importButton != null) {
				expect.soft(importButton.x).toBeGreaterThanOrEqual(0);
				expect.soft(importButton.x+importButton.width).toBeLessThanOrEqual(
					width,
				);
			}
			const content = editor(page, "first-strategy").locator(".cm-content");
			await content.scrollIntoViewIfNeeded();
			await expect(content).toBeInViewport();
			await content.click();
			await content.press("ControlOrMeta+End");
			await page.keyboard.insertText("\n# responsive editor check\n");
			await expect(content).toContainText("# responsive editor check");
			await capture("editor");

			await page.getByRole("button", { name: "Show hint", exact: true }).first()
				.click();
			const hint = page.getByText(
				"The prisoners can meet beforehand. How can this help?",
				{ exact: true },
			);
			await expect(hint).toBeVisible();
			await hint.scrollIntoViewIfNeeded();
			await capture("hint");

			await page.getByRole("button", { name: "New room", exact: true }).click();
			const dialog = page.getByRole("dialog");
			await expect(dialog).toBeInViewport({ ratio: 1 });
			await expect(dialog.getByRole("button", { name: "Cancel" }))
				.toBeInViewport({ ratio: 1 });
			await capture("new-room-dialog");
			await dialog.getByRole("button", { name: "Cancel" }).click();
			await expect(dialog).not.toBeVisible();
		},
	);
}

test(
	"Solution zoo fits phone, tablet, and desktop widths",
	async ({ page }, info) => {
		test.setTimeout(180_000);
		await openPuzzle(page);
		await revealSections(page);
		const zoo = page.getByRole("heading", {
			name: "Solution zoo",
			exact: true,
		});
		await expect(zoo).toBeVisible();
		for (const width of VIEWPORT_WIDTHS) {
			await page.setViewportSize({ width, height: 900 });
			await zoo.scrollIntoViewIfNeeded();
			await page.evaluate(() => document.fonts.ready);
			const path = info.outputPath(`solution-zoo-${width}.png`);
			await page.screenshot({ path, animations: "disabled" });
			await info.attach(`Solution zoo ${width}px`, {
				path,
				contentType: "image/png",
			});
			expect.soft(
				await page.evaluate(() => document.documentElement.scrollWidth),
				`revealed puzzle should fit ${width}px`,
			).toBe(width);
			const bounds = await zoo.locator("..").locator("..").boundingBox();
			expect.soft(bounds).not.toBeNull();
			if (bounds != null) {
				expect.soft(bounds.x).toBeGreaterThanOrEqual(0);
				expect.soft(bounds.x+bounds.width).toBeLessThanOrEqual(width);
			}
			const impossible = page.getByRole("link", {
				name: "- An impossible challenge",
				exact: true,
			});
			if (await impossible.isVisible()) {
				expect.soft(
					await impossible.locator("span").evaluate(span => {
						const next = span.closest("li")!.nextElementSibling!.querySelector(
							"span",
						)!;
						const [text, nextText] = [span, next].map(element => {
							const range = document.createRange();
							range.selectNodeContents(element);
							return Array.from(range.getClientRects());
						});
						const lastLine = Math.max(...text!.map(rect => rect.bottom));
						const nextLine = Math.min(...nextText!.map(rect => rect.top));
						return lastLine <= nextLine+1;
					}),
					`outline labels should not overlap at ${width}px`,
				).toBe(true);
			}
		}
	},
);

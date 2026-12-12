import { ROOM_STATE } from "@/shared/api";
import { expect, type Page } from "@playwright/test";

export async function exportRoom(page: Page) {
	// XXX Capture the browser clipboard boundary without relying on an OS clipboard.
	await page.evaluate(() => {
		const clipboard = navigator.clipboard;
		const writeText = clipboard.writeText.bind(clipboard);
		Object.assign(window, { exportedRoom: null });
		clipboard.writeText = async text => {
			Object.assign(window, { exportedRoom: text });
			clipboard.writeText = writeText;
		};
	});
	await page.getByRole("button", { name: "Export", exact: true }).click();
	await expect.poll(() =>
		page.evaluate(() => Reflect.get(window, "exportedRoom") as string | null)
	).not.toBeNull();
	const copied = page.getByRole("dialog").filter({
		has: page.getByRole("heading", { name: "Copied", exact: true }),
	});
	await expect(copied).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(copied).toBeHidden();
	return page.evaluate(() => Reflect.get(window, "exportedRoom") as string);
}

export async function readRoom(page: Page) {
	return ROOM_STATE.parse(JSON.parse(await exportRoom(page)) as unknown);
}

export async function importRoom(page: Page, json: string) {
	await page.getByRole("button", { name: "Import", exact: true }).click();
	await page.locator("input[name=room]").fill(json);
	await page.locator("form").filter({ has: page.locator("input[name=room]") })
		.getByRole("button", { name: "Import", exact: true }).click();
}

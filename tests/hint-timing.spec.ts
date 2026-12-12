import { DEFAULT_EDITOR_STATE, ROOM_STATE } from "@/shared/api";
import { expect } from "@playwright/test";
import { openPuzzle, revealSections, test } from "./helpers";
import { importRoom, readRoom } from "./room.helpers";

const START = new Date("2026-01-01T12:00:00Z");
const SCHEDULES = [
	["first strategy", [10, 10, 10]],
	["random start", [5, 10]],
	["uniform prisoners", [10, 10]],
	["three-state switch", [5, 10]],
	["optimization", [10, 15, 10, 15]],
	["impossible challenge", [10, 20, 20, 45, 45, 20, null]],
] as const;

for (const [index, [name, schedule]] of SCHEDULES.entries()) {
	test(`${name}: hint countdowns expire without revealing and reset after each reveal`, async ({ page }) => {
		await page.clock.setFixedTime(START);
		await openPuzzle(page);
		await revealSections(page);
		const state = await readRoom(page);
		const editors = new Map(state.editors);
		for (const id of ["first-strategy", "uniformity-small"]) {
			editors.set(id, {
				...DEFAULT_EDITOR_STATE,
				content: "",
				...editors.get(id),
				doneAt: new Date(START.getTime()-60_000),
				solved: "skipped",
			});
		}
		await importRoom(
			page,
			JSON.stringify(
				ROOM_STATE.encode({ ...state, createdAt: START, editors }),
			),
		);
		const hints = page.getByRole("heading", { name: "Hints", exact: true }).nth(
			index,
		).locator("..").locator("..");
		let time = START.getTime();
		for (const [hint, minutes] of schedule.entries()) {
			await hints.getByRole("button", { name: `#${hint+1}`, exact: true })
				.click();
			const panel = hints.locator(
				"div[style*=\"translate:\"][style*=\"height:\"]",
			).nth(hint);
			if (minutes == null) {
				await expect(panel).not.toContainText(/I would wait|It’s about time/);
			} else {
				const wait = panel.getByText(`I would wait ${minutes} more minutes.`, {
					exact: false,
				});
				await expect(wait).toBeVisible();
				await page.clock.setFixedTime(time+(minutes-1)*60_000);
				await expect(
					panel.getByText("I would wait 1 more minute.", { exact: false }),
				).toBeVisible();
				time += minutes*60_000;
				await page.clock.setFixedTime(time);
				await expect(panel.getByText("It’s about time.", { exact: false }))
					.toBeVisible();
			}
			await expect(
				panel.getByRole("button", { name: "Show hint", exact: true }),
			).toHaveCount(1);
			if (hint+1 < schedule.length) {
				await expect(
					hints.getByRole("button", { name: `#${hint+2}`, exact: true }),
				).toBeDisabled();
			}
			await panel.getByRole("button", { name: "Show hint", exact: true })
				.click();
		}
		await expect(hints.getByRole("button", { name: "Show hint", exact: true }))
			.toHaveCount(0);
	});
}

test("revealing a solution resets hint countdowns", async ({ page }) => {
	await page.clock.setFixedTime(START);
	await openPuzzle(page);
	const hints = page.getByRole("heading", { name: "Hints", exact: true })
		.first().locator("..").locator("..");
	await page.clock.setFixedTime(START.getTime()+9*60_000);
	await expect(hints).toContainText("I would wait 1 more minute.");
	await page.getByRole("button", { name: "Spoil solution", exact: true })
		.first().click();
	await page.getByRole("dialog").getByRole("button", {
		name: "Spoil it",
		exact: true,
	}).click();
	await expect(hints).toContainText("I would wait 10 more minutes.");
	await expect(
		hints.getByRole("button", { name: "Show hint", exact: true }).first(),
	).toBeVisible();
});

import { parseServerEnv } from "@/server/src/config";
import { Database } from "@/server/src/db";
import { hashToken } from "@/server/src/security";
import {
	CLIENT_TO_SERVER_MESSAGE,
	DEFAULT_EDITOR_STATE,
	ROOM_STATE,
	ROOM_UPDATE,
} from "@/shared/api";
import { LARGE_PRISONER_COUNTS, SWITCH_RESULT } from "@/shared/puzzle-types";
import { expect } from "@playwright/test";
import { openPuzzle, revealSections, test } from "./helpers";
import { leaderboard } from "./leaderboard.helpers";
import { importRoom, readRoom } from "./room.helpers";
import { connectRpc } from "./rpc.helpers";

const OWNER_TOKEN = "pagination-owner";

test("leaderboard pages show rank order, find the owner, and recover after deleting the last row", async ({ page, server }) => {
	const database = new Database(
		parseServerEnv({
			DEV: "1",
			SECRET_SEED: "e2e-real-judge-seed",
			DATABASE_PATH: server.databasePath,
		}),
	);
	try {
		const result = SWITCH_RESULT.encode(
			new Map(
				LARGE_PRISONER_COUNTS.map(
					n => [n, { sumSteps: n*50, sumSquareSteps: n*n*50, count: 50 }]
				),
			),
		);
		await database.db.insertInto("leaderboard").values(
			Array.from(
				{ length: 21 },
				(_, index) => ({
					id: index+1,
					created_at: new Date(),
					leaderboard: "switch-uniform-random",
					name: `Player ${index+1}`,
					token_hash: hashToken(OWNER_TOKEN),
					code: "",
					result_json: result,
					seed: 69,
					score: index+1,
					ip: "fixture",
					deleted: 0 as const,
				}),
			),
		).execute();
		await openPuzzle(page);
		await revealSections(page);
		const state = await readRoom(page);
		const editors = new Map(state.editors);
		editors.set("uniform-random-optimization", {
			...DEFAULT_EDITOR_STATE,
			content: "",
			...editors.get("uniform-random-optimization"),
			doneAt: new Date(),
			solved: "skipped",
			leaderboardSubmission: {
				type: "ok",
				data: { id: 21, token: OWNER_TOKEN, name: "Player 21" },
			},
		});
		await importRoom(
			page,
			JSON.stringify(ROOM_STATE.encode({ ...state, editors })),
		);
		const root = leaderboard(page);
		const previous = root.locator("button:has(.lucide-chevron-left)");
		const next = root.locator("button:has(.lucide-chevron-right)");
		await expect(root.getByText("21-21 of 21", { exact: true })).toBeVisible();
		await expect(page.getByAltText("Your leaderboard entry")).toBeVisible();
		await expect(next).toBeDisabled();
		await expect(previous).toBeEnabled();
		await previous.click();
		await expect(root.getByText("1-20 of 21", { exact: true })).toBeVisible();
		await expect(previous).toBeDisabled();
		await expect(next).toBeEnabled();
		const cells = root.locator(".content-center");
		await expect(cells).toHaveCount(140);
		for (let index = 0; index < 20; index++) {
			await expect(cells.nth(index*7)).toHaveText(`${index+1}`);
			await expect(cells.nth(index*7+1)).toHaveText(`Player ${index+1}`);
		}
		await next.click();
		await expect(root.getByText("21-21 of 21", { exact: true })).toBeVisible();
		const owner = root.locator("label").filter({
			has: page.getByAltText("Your leaderboard entry"),
		});
		using rpc = await connectRpc(server.backendRoot);
		for (const name of ["A", "", "a".repeat(21), " leading", "bad!"]) {
			await owner.getByRole("textbox").fill(name);
			expect(
				await owner.getByRole("textbox").evaluate(input =>
					(input as HTMLInputElement).checkValidity()
				),
			).toBe(false);
			expect(
				(await rpc.call("getLeaderboard", {
					leaderboard: "switch-uniform-random",
				})).rows.find(row => row.id == 21)?.name,
			).toBe("Player 21");
		}
		for (const name of ["AB", "a".repeat(20), "Ab _-9"]) {
			await owner.getByRole("textbox").fill(name);
			expect(
				await owner.getByRole("textbox").evaluate(input =>
					(input as HTMLInputElement).checkValidity()
				),
			).toBe(true);
			await expect.poll(async () =>
				(await rpc.call("getLeaderboard", {
					leaderboard: "switch-uniform-random",
				})).rows.find(row => row.id == 21)?.name
			).toBe(name);
		}
		await owner.getByRole("button").click();
		await expect.poll(async () =>
			(await rpc.call("getLeaderboard", {
				leaderboard: "switch-uniform-random",
			})).total
		).toBe(20);
		await expect(root.getByText("1-20 of 20", { exact: true })).toBeVisible();
		await expect(cells).toHaveCount(140);
		await expect(previous).toBeDisabled();
		await expect(next).toBeDisabled();
		await page.reload();
		await expect(root.getByText("1-20 of 20", { exact: true })).toBeVisible();
	} finally {
		await database.db.destroy();
	}
});

test("submission name boundaries reject invalid names before sending a request", async ({ page }) => {
	let submitted = false;
	page.on("websocket", socket => {
		if (new URL(socket.url()).pathname != "/api") return;
		socket.on("framesent", event => {
			const message = CLIENT_TO_SERVER_MESSAGE.parse(
				JSON.parse(event.payload as string) as unknown,
			);
			if (message.method == "submit") submitted = true;
			if (message.method == "sendRoomUpdate") {
				const update = ROOM_UPDATE.parse(message.req);
				if (
					update.type == "runUpdate"
					&& update.update.type == "submitToLeaderboard"
				) submitted = true;
			}
		});
	});
	await openPuzzle(page);
	await revealSections(page);
	await page.locator("#uniform-random-optimization + div").getByRole("button", {
		name: "Spoil solution",
		exact: true,
	}).click();
	await page.getByRole("dialog").getByRole("button", {
		name: "Spoil it",
		exact: true,
	}).click();
	const form = page.locator("form").filter({
		has: page.getByRole("heading", { name: "Submit solution", exact: true }),
	});
	const name = form.getByRole("textbox");
	for (const value of ["", "A", "a".repeat(21), " leading", "bad!"]) {
		await name.fill(value);
		expect(
			await name.evaluate(input => (input as HTMLInputElement).checkValidity()),
		).toBe(false);
		await form.getByRole("button", { name: "Submit", exact: true }).click();
		expect(submitted).toBe(false);
	}
	for (const value of ["AB", "a".repeat(20), "Ab _-9"]) {
		await name.fill(value);
		expect(
			await name.evaluate(input => (input as HTMLInputElement).checkValidity()),
		).toBe(true);
	}
});

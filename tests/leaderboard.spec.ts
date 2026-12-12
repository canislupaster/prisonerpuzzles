import { expect } from "@playwright/test";
import { expectAccepted } from "./helpers";
import {
	editor,
	editorButtons,
	enterCode,
	openPuzzle,
	revealSections,
	runButton,
	test,
} from "./helpers";
import { connectRpc } from "./rpc.helpers";
import { RANDOM } from "./strategies";

for (const reject of [false, true]) {
	test(
		reject
			? "judge rejects edited code after a successful local run"
			: "a judged entry survives a server restart",
		async ({ page, server }) => {
			test.setTimeout(180_000);
			await openPuzzle(page);
			await revealSections(page);
			const id = "uniform-random-optimization";
			await enterCode(page, id, RANDOM);
			await runButton(editor(page, id)).click();
			await expectAccepted(editor(page, id));
			if (reject) {
				await editorButtons(editor(page, id)).nth(2).click();
				await enterCode(page, id, "def enter():\n  return True");
			}
			const form = page.locator("form").filter({
				has: page.getByRole("heading", {
					name: "Submit solution",
					exact: true,
				}),
			});
			await form.getByRole("textbox").fill("E2E Player");
			await form.getByRole("button", { name: "Submit", exact: true }).click();
			if (reject) {
				await expect(
					page.getByText("Runner error, maybe try other seeds", {
						exact: false,
					}),
				).toBeVisible({ timeout: 45_000 });
				using rpc = await connectRpc(server.backendRoot);
				const empty = { rows: [], total: 0 };
				expect(
					await rpc.call("getLeaderboard", {
						leaderboard: "switch-uniform-random",
					}),
				).toEqual(empty);
				await page.reload();
				expect(
					await rpc.call("getLeaderboard", {
						leaderboard: "switch-uniform-random",
					}),
				).toEqual(empty);
				await server.restart();
				using restarted = await connectRpc(server.backendRoot);
				expect(
					await restarted.call("getLeaderboard", {
						leaderboard: "switch-uniform-random",
					}),
				).toEqual(empty);
			} else {
				await expect(page.getByAltText("Your leaderboard entry")).toBeVisible({
					timeout: 45_000,
				});
				await server.restart();
				await page.reload();
				await expect(page.getByAltText("Your leaderboard entry")).toBeVisible({
					timeout: 30_000,
				});
			}
		},
	);
}

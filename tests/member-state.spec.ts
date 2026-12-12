import { expect, type Locator, type Page } from "@playwright/test";
import { editor, enterCode, joinPeer, openPuzzle, test } from "./helpers";
import { readRoom } from "./room.helpers";

const EDITOR_MARKER = "# shared-selection-marker";

async function selectMarker(content: Locator) {
	await content.press("ControlOrMeta+End");
	await content.press("ArrowUp");
	await content.press("Home");
	await content.press("Shift+End");
	await expect.poll(() =>
		content.evaluate(element =>
			element.ownerDocument.getSelection()?.toString()
		)
	).toBe(EDITOR_MARKER);
}

function members(page: Page) {
	return page.getByRole("heading", { name: "Denizens", exact: true }).locator(
		"..",
	);
}

test("renames, cursors, and selections reach current and late players and clear on departure", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	const lateContext = await browser.newContext({ baseURL, viewport });
	try {
		await openPuzzle(page);
		const peer = await context.newPage();
		await joinPeer(page, peer);
		await members(peer).getByRole("textbox").fill("Cursor Player");
		await expect(members(page).getByRole("listitem")).toContainText(
			"Cursor Player",
		);
		await enterCode(peer, "first-strategy", EDITOR_MARKER);
		const content = editor(peer, "first-strategy").locator(".cm-content");
		await selectMarker(content);
		const root = editor(page, "first-strategy");
		await expect(root.locator(".cm-collab-cursor")).toHaveCount(1);
		await expect(root.locator(".cm-collab-member-widget")).toContainText(
			"Cursor Player",
		);
		await expect(root.locator(".cm-collab-member-selection")).not.toHaveCount(
			0,
		);
		const late = await lateContext.newPage();
		await joinPeer(page, late);
		await expect(
			members(late).getByRole("listitem").filter({ hasText: "Cursor Player" }),
		).toHaveCount(1);
		await expect(
			editor(late, "first-strategy").locator(".cm-collab-member-widget"),
		).toContainText("Cursor Player");
		await expect(
			editor(late, "first-strategy").locator(".cm-collab-member-selection"),
		).not.toHaveCount(0);
		await members(peer).getByRole("textbox").fill("Renamed Cursor");
		await content.click();
		await selectMarker(content);
		for (const player of [page, late]) {
			await expect(
				members(player).getByRole("listitem").filter({
					hasText: "Renamed Cursor",
				}),
			).toHaveCount(1);
			await expect(
				editor(player, "first-strategy").locator(".cm-collab-member-widget"),
			).toContainText("Renamed Cursor");
		}
		await content.click();
		const position = await content.boundingBox();
		if (!position) throw new Error("Missing editor bounds");
		await peer.mouse.move(position.x+20, position.y+10);
		await expect.poll(async () => {
			const state = await readRoom(page);
			const id = [...state.memberInfo].find(([, member]) =>
				member.name == "Renamed Cursor"
			)?.[0];
			return id != null
				&& state.memberPointers.get(id)?.pointer?.some(pointer =>
					pointer.weight > 0
				);
		}).toBe(true);
		await expect(page.locator(".member-pointer-canvas")).toHaveCount(1);
		await peer.getByRole("button", { name: "New room", exact: true }).click();
		await peer.getByRole("dialog").getByRole("button", {
			name: "New room",
			exact: true,
		}).click();
		await expect(page.locator(".member-pointer-canvas")).toHaveCount(0);
		for (const player of [page, late]) {
			await expect(
				members(player).getByRole("listitem").filter({
					hasText: "Renamed Cursor",
				}),
			).toHaveCount(0);
			await expect(
				editor(player, "first-strategy").locator(
					".cm-collab-cursor, .cm-collab-member-selection, .cm-collab-member-widget",
				),
			).toHaveCount(0);
			const state = await readRoom(player);
			for (const id of state.memberPointers.keys()) {
				expect(state.memberInfo.has(id)).toBe(true);
			}
			expect(
				[...state.memberInfo.values()].some(member =>
					member.name == "Renamed Cursor"
				),
			).toBe(false);
		}
		await expect(
			editor(peer, "first-strategy").locator(
				".cm-collab-cursor, .cm-collab-member-selection",
			),
		).toHaveCount(0);
	} finally {
		await context.close();
		await lateContext.close();
	}
});

test("page text selections reach current and late players and clear when the member leaves", async ({ page, browser, baseURL, viewport }) => {
	const context = await browser.newContext({ baseURL, viewport });
	const lateContext = await browser.newContext({ baseURL, viewport });
	try {
		await openPuzzle(page);
		const peer = await context.newPage();
		await joinPeer(page, peer);
		await members(peer).getByRole("textbox").fill("Text Selector");
		const paragraph = peer.getByText(
			"This is a classic puzzle, but I bet it will find fresh ears here.",
			{ exact: false },
		);
		await paragraph.scrollIntoViewIfNeeded();
		await paragraph.evaluate(element => {
			const range = document.createRange();
			range.selectNodeContents(element);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
		});
		await expect.poll(async () => {
			const state = await readRoom(page);
			const id = [...state.memberInfo].find(([, member]) =>
				member.name == "Text Selector"
			)?.[0];
			return id != null && state.memberPointers.get(id)?.selection != null;
		}).toBe(true);
		const late = await lateContext.newPage();
		await joinPeer(page, late);
		for (const player of [page, late]) {
			await expect(
				player.locator("div[inert] span").filter({ hasText: "Text Selector" }),
			).toHaveCount(1);
		}
		await peer.close();
		for (const player of [page, late]) {
			await expect(
				player.locator("div[inert] span").filter({ hasText: "Text Selector" }),
			).toHaveCount(0);
			await expect(
				members(player).getByRole("listitem").filter({
					hasText: "Text Selector",
				}),
			).toHaveCount(0);
		}
	} finally {
		await context.close();
		await lateContext.close();
	}
});

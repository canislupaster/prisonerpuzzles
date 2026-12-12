import {
	CLIENT_TO_SERVER_MESSAGE,
	SERVER_TO_CLIENT_MESSAGE,
} from "@/shared/api";
import { expect, type Page } from "@playwright/test";
import { test } from "./helpers";

const TOKEN = "holiday-test-token";
const NAME = "Avery";
const CHECK_INTERVAL = 5*60_000;

// XXX The virtual clock controls the physics animation in these tests.
test.use({ animationFrameRate: null });

async function mockNameLookup(page: Page, name: string | null) {
	const tokens: unknown[] = [];
	await page.routeWebSocket("**/api", socket => {
		const server = socket.connectToServer();
		socket.onMessage(message => {
			const request = CLIENT_TO_SERVER_MESSAGE.parse(
				JSON.parse(message as string),
			);
			if (request.method != "getName") {
				server.send(message);
				return;
			}
			tokens.push(request.req);
			socket.send(
				JSON.stringify(
					SERVER_TO_CLIENT_MESSAGE.encode({
						type: "rpcResponse",
						id: request.id,
						response: { type: "ok", data: name },
					}),
				),
			);
		});
	});
	return tokens;
}

test("a fresh puzzle visit without a token opens a present without a name lookup", async ({ page }) => {
	const tokens = await mockNameLookup(page, NAME);
	await page.clock.install();
	await page.addInitScript(() => {
		Math.random = () => 0;
	});
	await page.goto("/switch");
	await expect(page.locator("#first-strategy .cm-content")).toBeVisible();
	await page.clock.fastForward(CHECK_INTERVAL);
	await expect(page.getByAltText("Go up")).toBeVisible();
	await expect(page.getByText("hope u enjoyed,", { exact: false })).toHaveCount(
		0,
	);
	expect(tokens).toEqual([]);
	expect(await page.evaluate(() => localStorage.getItem("token"))).toBeNull();
});

test("an unrecognized token still opens a present when the timer hits", async ({ page }) => {
	const tokens = await mockNameLookup(page, null);
	await page.clock.install();
	await page.addInitScript(() => {
		Math.random = () => 0;
	});
	await page.goto(`/switch?token=${TOKEN}`);
	await expect(page.locator("#first-strategy .cm-content")).toBeVisible();
	await expect.poll(() => tokens).toEqual([TOKEN]);
	await page.clock.fastForward(CHECK_INTERVAL);
	await expect(page.getByAltText("Go up")).toBeVisible();
	await expect(page.getByText("hope u enjoyed,", { exact: false })).toHaveCount(
		0,
	);
	expect(await page.evaluate(() => localStorage.getItem("token"))).toBe(TOKEN);
});

test("the presents query opens a completed present for a recognized token", async ({ page, browserErrors }) => {
	const tokens = await mockNameLookup(page, NAME);
	await page.addInitScript(() => {
		localStorage.setItem("present-done", "1");
		Math.random = () => .5;
	});
	await page.goto(`/switch?token=${TOKEN}&presents`);
	await expect(page.getByAltText("Go up")).toBeVisible();
	await expect.poll(() => tokens).toEqual([TOKEN]);
	expect(browserErrors).toEqual([]);
});

test("splitting a present and reaching the goal unlocks a greeting that survives reload", async ({ page }) => {
	const tokens = await mockNameLookup(page, NAME);
	await page.clock.install();
	await page.addInitScript(() => {
		Math.random = () => .5;
	});
	await page.goto(`/switch?token=${TOKEN}`);
	const puzzle = page.locator("#first-strategy .cm-content");
	await expect(puzzle).toBeVisible();
	await expect.poll(() => tokens).toEqual([TOKEN]);
	const scenery = page.getByAltText("Go up");
	const closer = page.getByText("hope u enjoyed,", { exact: false });
	await expect(scenery).toHaveCount(0);
	await page.clock.fastForward(CHECK_INTERVAL);
	await expect(scenery).toHaveCount(0);
	await page.evaluate(() => {
		Math.random = () => .05;
	});
	const matterModule = page.waitForResponse(response =>
		new URL(response.url()).pathname.endsWith("/matter-js.js")
	);
	// XXX The first lazy load can remount the opener under the app's Suspense fallback.
	await expect.poll(async () => {
		if (await scenery.count() == 0) {
			await page.clock.fastForward(CHECK_INTERVAL);
		}
		return scenery.isVisible();
	}).toBe(true);
	await expect(closer).toHaveCount(0);
	const back = page.getByRole("button", { name: "Back to puzzle" });
	await expect(back).toHaveCount(0);
	expect(await page.evaluate(() => localStorage.getItem("present-done")))
		.toBeNull();

	const canvas = page.locator("canvas.fixed.z-50");
	await canvas.evaluate(async (element, moduleUrl) => {
		type Point = { x: number; y: number };
		type Body = { position: Point };
		type Engine = {
			world: { composites: { label: string; bodies: Body[] }[] };
		};
		const { default: matter } = await import(moduleUrl) as {
			default: {
				Engine: { update(engine: Engine, delta: number): Engine };
				Body: { setPosition(body: Body, position: Point): void };
			};
		};
		const update = matter.Engine.update;
		matter.Engine.update = (engine, delta) => {
			const result = update(engine, delta);
			const bodies = engine.world.composites.find(x => x.label == "presents")
				?.bodies;
			if (bodies == null) return result;
			element.dataset["presentCount"] = `${bodies.length}`;
			const first = bodies[0];
			if (first != null) {
				element.dataset["presentY"] = `${first.position.y}`;
				if (element.hasAttribute("data-lift-present")) {
					matter.Body.setPosition(first, { x: first.position.x, y: -5_001 });
					element.removeAttribute("data-lift-present");
				}
			}
			return result;
		};
	}, (await matterModule).url());
	await expect(canvas).toHaveAttribute("data-present-count", "1");
	const box = (await canvas.boundingBox())!;
	await canvas.click({ position: { x: 10, y: 10 } });
	await expect(canvas).toHaveAttribute("data-present-count", "1");
	await expect.poll(async () =>
		Math.abs(Number(await canvas.getAttribute("data-present-y"))+64)
	).toBeLessThan(10);
	await canvas.click({ position: { x: box.width/2, y: box.height-64 } });
	await expect(canvas).toHaveAttribute("data-present-count", "2");
	await expect(back).toHaveCount(0);

	await canvas.evaluate(element =>
		element.setAttribute("data-lift-present", "")
	);
	await expect(page.getByRole("heading", { name: NAME, exact: true }))
		.toBeVisible();
	await expect(page.getByText("from your favorite wolf", { exact: true }))
		.toBeVisible();
	await expect.poll(() =>
		page.evaluate(() => localStorage.getItem("present-done"))
	).toBe("1");
	await expect(closer).toHaveCount(0);
	await back.click();
	await expect(canvas).toHaveCount(0);
	await expect(closer).toBeVisible();
	await expect(closer).toMatchAriaSnapshot(
		`- paragraph: /hope u enjoyed, ${NAME}\\s*\\./`,
	);
	await expect(puzzle).toBeVisible();

	const lookupsBeforeReload = tokens.length;
	await page.reload();
	await expect.poll(() => tokens.slice(lookupsBeforeReload)).toEqual([TOKEN]);
	await expect(closer).toBeVisible();
	await page.evaluate(() => {
		Math.random = () => 0;
	});
	await page.clock.fastForward(CHECK_INTERVAL);
	await expect(scenery).toHaveCount(0);
});

import { defineConfig } from "@playwright/test";

/** idk what my agent is up to here 🤡 */
const NODE_TESTS = [
	"backup.spec.ts",
	"judge.spec.ts",
	"rpc-validation.spec.ts",
];

const CI = Boolean(process.env["CI"]);
const TEST_MATCH = "*.spec.ts";

// only run a subset of tests across all browsers in CI
const SECONDARY_BROWSER_TEST_MATCH = CI
	? ["editor.spec.ts", "responsive.spec.ts", "wasm.spec.ts"]
	: TEST_MATCH;

export default defineConfig({
	testDir: "tests",
	testMatch: TEST_MATCH,
	globalTimeout: 60_000*20,
	globalSetup: CI ? "./tests/build-client.ts" : undefined,
	workers: CI ? 2 : 1,
	fullyParallel: CI,
	timeout: 120_000,
	expect: { timeout: 15_000 },
	retries: 0,
	reporter: CI ? [["list"], ["html", { open: "never" }]] : "list",
	use: {
		viewport: { width: 1536, height: 900 },
		trace: "off",
		screenshot: "only-on-failure",
	},
	projects: [
		{
			name: "chromium",
			testIgnore: NODE_TESTS,
			use: {
				browserName: "chromium",
				launchOptions: CI ? { args: ["--disable-webgl"] } : undefined,
			},
		},
		...(["firefox", "webkit"] as const).map(browserName => ({
			name: browserName,
			testMatch: SECONDARY_BROWSER_TEST_MATCH,
			testIgnore: NODE_TESTS,
			use: { browserName },
		})),
		{ name: "node", testMatch: NODE_TESTS },
	],
});

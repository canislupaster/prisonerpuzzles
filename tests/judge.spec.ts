import { expect, test } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { STRATEGY_MUTATIONS } from "./strategy-mutations";

const EXEC_FILE = promisify(execFile);
const ROOT = join(import.meta.dirname, "..");

for (
	const scenario of [
		"authorization",
		"scoring",
		"rejection",
		"worker-crash",
		"timeout",
		"busy",
		"rate-limit",
		"adversary-invalid",
		"adversary-signal-prefix",
		"cheese-countdown-off",
		"cheese-countdown-random",
		"cheese-countdown-uniform",
		"cheese-countdown-tristate",
		"cheese-countdown-off-long",
		"cheese-countdown-random-long",
		"cheese-countdown-uniform-long",
		"cheese-countdown-tristate-long",
		"cheese-id-uniform",
		"cheese-id-tristate",
		...STRATEGY_MUTATIONS.map(mutation => `mutation-${mutation.name}`),
		"mutation-valid-off",
		"mutation-valid-random",
		"mutation-valid-uniform",
		"mutation-valid-tristate",
	]
) {
	test(`judge: ${scenario}`, async ({}, info) => {
		await mkdir(info.outputDir, { recursive: true });
		const result = await EXEC_FILE(process.execPath, [
			"--import",
			join(ROOT, "server/node_modules/tsx/dist/loader.mjs"),
			join(ROOT, "tests/judge-harness.ts"),
			scenario,
			info.outputPath("judge.sqlite"),
		], { cwd: ROOT, timeout: 100_000, maxBuffer: 8*1024*1024 });
		await info.attach("judge log", {
			body: result.stdout+result.stderr,
			contentType: "text/plain",
		});
		expect(result.stdout).toContain(`PASS ${scenario}`);
	});
}

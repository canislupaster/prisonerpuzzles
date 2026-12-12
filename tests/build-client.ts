import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

export async function buildClient() {
	const build = await promisify(execFile)("pnpm", [
		"--filter",
		"client",
		"build",
	], {
		cwd: join(import.meta.dirname, ".."),
		env: {
			...process.env,
			ROOT_URL: "http://localhost:8787",
			GA_MEASUREMENT_ID: "G-E2ETEST1234",
		},
		maxBuffer: 8*1024*1024,
	});
	return build.stdout+build.stderr;
}

export default async function globalSetup() {
	await buildClient();
}

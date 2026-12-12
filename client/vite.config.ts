import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { join } from "path";
import { defineConfig, loadEnv } from "vite";
import { ViteImageOptimizer } from "vite-plugin-image-optimizer";

export default defineConfig(({ mode }) => {
	const environment = loadEnv(mode, "../", "");
	const serverUrl = environment["DEV_SERVER_URL"] ?? "http://localhost:8787";
	const configuredRootUrl = environment["ROOT_URL"];
	if (configuredRootUrl == undefined || configuredRootUrl == "") {
		throw new Error("ROOT_URL is required");
	}
	process.env["VITE_ROOT_URL"] = configuredRootUrl.replace(/\/$/, "");
	const analyticsId = environment["GA_MEASUREMENT_ID"];
	if (analyticsId == null && mode != "dev") {
		throw new Error("Analytics required for prod (otherwise I'd forget)");
	}
	process.env["VITE_GA_MEASUREMENT_ID"] = analyticsId;
	return {
		envDir: "..",
		resolve: {
			alias: {
				"@": join(import.meta.dirname, ".."),
				path: import.meta.resolve("pathe"),
			},
		},
		worker: { format: "es" },
		assetsInclude: ["**/*.pyi"],
		plugins: [
			preact({
				prerender: {
					enabled: true,
					renderTarget: "#app",
					previewMiddlewareEnabled: true,
					// 404 is not special, but render it as a generic not found route.
					additionalPrerenderRoutes: ["/404"],
					previewMiddlewareFallback: "/404",
				},
			}),
			tailwindcss(),
			ViteImageOptimizer({ webp: { quality: 80 } }),
		],
		server: {
			proxy: {
				"/api": { target: serverUrl, changeOrigin: true, ws: true },
				"/health": { target: serverUrl, changeOrigin: true },
			},
			// apparently these get dropped on 304 responses for the wasm
			headers: {
				"Cross-Origin-Opener-Policy": "same-origin",
				"Cross-Origin-Embedder-Policy": "require-corp",
			},
		},
	};
});

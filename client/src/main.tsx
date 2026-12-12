import "./zod-config";
import {
	hydrate,
	LocationProvider,
	prerender as renderToString,
} from "preact-iso";
import { Suspense } from "preact/compat";
import { App } from "./app";
import { ROOT_URL } from "./constants";
import { getPrerenderHead, Meta } from "./meta";
import "./style.css";
import { LoadingPage, SiteFrame } from "./ui";

function createApp() {
	return (
		<LocationProvider>
			<Meta />
			<SiteFrame>
				<Suspense fallback={<LoadingPage />}>
					<App />
				</Suspense>
			</SiteFrame>
		</LocationProvider>
	);
}

hydrate(createApp());

export async function prerender({ url = "/" }: { url?: string } = {}) {
	const rendered = await renderToString(createApp());
	const pathname = new URL(url, ROOT_URL).pathname;
	return { ...rendered, head: getPrerenderHead(pathname) };
}

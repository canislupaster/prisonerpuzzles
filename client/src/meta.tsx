import socialImage from "@/client/src/og.png";
import {
	PUZZLES,
	SITE_DESCRIPTION,
	SITE_NAME,
	type SITEMAP_PATHS,
} from "@/shared/constants";
import { useLocation } from "preact-iso";
import { useEffect } from "preact/hooks";
import { ROOT_URL } from "./constants";

type CanonicalPath = (typeof SITEMAP_PATHS)[number];
type PageMetaDefinition = {
	title: string;
	description?: string;
	canonical: CanonicalPath;
};

const PAGE_META: readonly PageMetaDefinition[] = [
	...PUZZLES.map(v => ({ ...v, canonical: `/${v.path}` as const })),
	{ title: SITE_NAME, description: SITE_DESCRIPTION, canonical: "/" },
];

function getPageMeta(pathname: string) {
	const normalizedPathname = pathname == "/"
		? "/"
		: pathname.replace(/\/$/, "");
	const definition = PAGE_META.find(({ canonical }) =>
		normalizedPathname == canonical
	);
	const title = definition?.title ?? "Not found";
	return {
		title: title === SITE_NAME ? title : `${title} | ${SITE_NAME}`,
		description: definition?.description ?? SITE_DESCRIPTION,
		canonical: definition?.canonical,
	};
}

function getMetaTags(pathname: string) {
	const meta = getPageMeta(pathname);
	const tags: Record<string, string>[] = [
		{ name: "description", content: meta.description },
		{
			name: "robots",
			content: meta.canonical === undefined
				? "noindex,nofollow"
				: "index,follow",
		},
		{ property: "og:type", content: "website" },
		{ property: "og:title", content: meta.title },
		{ property: "og:description", content: meta.description },
		{ property: "og:image", content: new URL(socialImage, ROOT_URL).href },
		{ property: "og:image:width", content: "800" },
		{ property: "og:image:height", content: "420" },
		{ property: "og:image:alt", content: "Prisoner puzzles logo" },
		{ property: "og:url", content: `${ROOT_URL}${meta.canonical ?? pathname}` },
		{ name: "twitter:card", content: "summary_large_image" },
	];
	return { ...meta, tags };
}

export function Meta() {
	const location = useLocation();
	useEffect(() => {
		const pathname = new URL(location.url, ROOT_URL).pathname;
		const meta = getMetaTags(pathname);
		document.title = meta.title;
		document.head.querySelectorAll(
			`link[rel="canonical"], meta[name="description"], meta[name="robots"], meta[property^="og:"], meta[name^="twitter:"]`,
		).forEach(element => {
			element.remove();
		});
		for (const props of meta.tags) {
			const tag = document.createElement("meta");
			for (const [name, value] of Object.entries(props)) {
				tag.setAttribute(name, value);
			}
			document.head.append(tag);
		}
		if (meta.canonical !== undefined) {
			const canonical = document.createElement("link");
			canonical.rel = "canonical";
			canonical.href = `${ROOT_URL}${meta.canonical}`;
			document.head.append(canonical);
		}
	}, [location.url]);
	return null;
}

const GOOGLE_ANALYTICS_ID = import.meta.env["VITE_GA_MEASUREMENT_ID"] as string
	| undefined;

export function getPrerenderHead(pathname: string) {
	const meta = getMetaTags(pathname);
	const elements = new Set<
		{ type: string; props: Record<string, string>; children?: string }
	>(meta.tags.map(props => ({ type: "meta", props })));
	if (meta.canonical !== undefined) {
		elements.add({
			type: "link",
			props: { rel: "canonical", href: `${ROOT_URL}${meta.canonical}` },
		});
	}
	if (GOOGLE_ANALYTICS_ID !== undefined) {
		elements.add({
			type: "script",
			props: {
				async: "",
				src:
					`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ANALYTICS_ID}`,
			},
		});
	}
	if (pathname === "/") {
		elements.add({
			type: "script",
			props: { type: "application/ld+json" },
			children: JSON.stringify({
				"@context": "https://schema.org",
				"@type": "CreativeWork",
				name: SITE_NAME,
				description: SITE_DESCRIPTION,
				url: `${ROOT_URL}/`,
			}),
		});
	}
	return { title: meta.title, elements };
}

declare global {
	var dataLayer: IArguments[] | undefined;
}

const GTAG = function gtag() {
	// eslint-disable-next-line prefer-rest-params -- gtag doesn't work with rest parameters (believe me, took a while).
	(window.dataLayer ??= []).push(arguments);
} as typeof gtag;

export function initializeAnalytics() {
	GTAG("js", new Date());
	GTAG("config", import.meta.env["VITE_GA_MEASUREMENT_ID"] as string);
}

export function trackEvent(
	name: Gtag.EventNames,
	params: Gtag.EventParams & { level_name?: string; success?: boolean },
) {
	GTAG("event", name, params);
}

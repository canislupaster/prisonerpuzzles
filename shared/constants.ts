export const SITE_NAME = "Prisoner puzzles";
export const SITE_DESCRIPTION =
	"A humble collection of prisoner-warden riddles.";
export const SITE_EMAIL = "contact@prisonerpuzzles.com";
export const LEGAL_NAME = "Thomas Marlowe";
export const CREATOR_LINK = "https://thomasqm.com";

export const PUZZLES = [{
	path: "switch",
	title: "A 1-bit communication puzzle",
	description:
		"With just a switch and lots of time, you can coordinate anything.",
}] as const;

export type PuzzlePath = (typeof PUZZLES)[number]["path"];

export const SITEMAP_PATHS = [
	"/",
	...PUZZLES.map(v => `/${v.path}` as const),
] as const;

export const BASIC_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
	dateStyle: "long",
});

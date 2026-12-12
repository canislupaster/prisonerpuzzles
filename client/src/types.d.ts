/// <reference types="vite/client" />

declare module "*.jpg" {
	const source: string;
	export default source;
}

declare module "*.png" {
	const source: string;
	export default source;
}

// this doesn't have a definitelytyped
declare module "cytoscape-cola" {
	import type { Ext } from "cytoscape";
	const cola: Ext;
	export default cola;
}

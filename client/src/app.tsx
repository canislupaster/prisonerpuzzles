import "disposablestack/auto";
import { lazy, Route, Router, useLocation } from "preact-iso";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { useStore } from "zustand";
import { initializeAnalytics } from "./analytics";
import { CLIENT_STATE } from "./api";
import { EditorProvider } from "./editor-provider";
import { FlagProvider } from "./flags";
import { HomePage } from "./pages/home";
import { NotFoundPage } from "./pages/not-found";
import { Pointers } from "./pointers";
import { MaybePresents } from "./present-opener";
import { LoadingAnimation, SwapAnimationProvider, Tooltip } from "./ui";

const SwitchPuzzle = lazy(async () =>
	(await import("@/client/src/pages/switch/switch")).SwitchPuzzle
);

export function App() {
	const location = useLocation();
	const lastPathRef = useRef<string>(null);
	const rootRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		initializeAnalytics();
	}, []);

	// Layout so the scroll applies immediately during route transitions.
	useLayoutEffect(() => {
		const hash = window.location.hash.slice(1);
		const hashElement = hash ? document.getElementById(hash) : null;

		const oldPath = lastPathRef.current;
		lastPathRef.current = `${location.path}#${hash}`;

		if (hashElement) {
			let frame: number;
			const getFrame = () => {
				hashElement.scrollIntoView({ block: "center", inline: "center" });
				return (frame = requestAnimationFrame(getFrame));
			};
			frame = getFrame();
			const timeout = window.setTimeout(() => {
				cancelAnimationFrame(frame);
			}, 200);
			return () => {
				clearTimeout(timeout);
				cancelAnimationFrame(frame);
			};
		} else if (oldPath != null && oldPath != lastPathRef.current) {
			window.scrollTo({ top: 0, left: 0, behavior: "instant" });
		}
	}, [location.path, location.url]);

	const connected = useStore(CLIENT_STATE, x => x.connected);
	const error = useStore(CLIENT_STATE, x => x.error);

	return (
		<div key={location.path} class="flex grow animate-fade-in flex-col"
			ref={rootRef}>
			<div className="fixed bottom-5 left-5 z-10 opacity-40 transition-all hover:opacity-100">
				{connected == null
					? <LoadingAnimation />
					: !connected
					? (
						<div className="flex items-center gap-2 bg-black p-3 py-1">
							<div className="size-3 animate-pulse rounded-full bg-red-500" />
							{error != null && <p>{error.message}</p>}
							<p className="text-accent italic">Reconnecting…</p>
						</div>
					)
					: (
						<Tooltip tooltip="Connected" positions={["right"]} padding={14}>
							<div className="size-3 rounded-full bg-green-500" />
						</Tooltip>
					)}
			</div>

			<SwapAnimationProvider>
				<EditorProvider>
					<FlagProvider>
						<Pointers rootRef={rootRef} />
						<Router>
							<Route path="/" component={HomePage} />
							<Route path="/switch" component={SwitchPuzzle} />
							<Route default component={NotFoundPage} />
						</Router>
					</FlagProvider>
				</EditorProvider>
				<MaybePresents />
			</SwapAnimationProvider>
		</div>
	);
}

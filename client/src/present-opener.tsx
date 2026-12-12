import { lazy } from "preact-iso";
import { Suspense } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import { createStore, useStore } from "zustand";
import { useImmediateAction } from "./action";
import { API_CLIENT, CLIENT_STATE } from "./api";
import { RainbowText } from "./ui";

const Presents = lazy(async () =>
	(await import("@/client/src/presents")).Presents
);

/** yeah im too lazy to wrap everything in yet another context */
const NAME_STORE = createStore<{ name: string | null; presentsDone: boolean }>(
	() => ({ name: null, presentsDone: false })
);

export function MaybePresents() {
	const [showPresents, setShowPresents] = useState(false);
	const isSinglePlayer = useStore(
		CLIENT_STATE,
		x => x.active()?.state.memberInfo.size == 1,
	);

	// move token to localstorage for persistence
	useEffect(() => {
		const token = new URLSearchParams(window.location.search).get("token");
		if (token == null) {
			return;
		}
		window.localStorage.setItem("token", token);
	}, []);

	const name = useImmediateAction(async () => {
		const token = window.localStorage.getItem("token");
		if (token == null) {
			return null;
		}
		const name = await API_CLIENT.call("getName", token);
		NAME_STORE.setState({ name });
		return name;
	}, []);

	useEffect(() => {
		if (new URLSearchParams(window.location.search).has("presents")) {
			// eslint-disable-next-line @eslint-react/set-state-in-effect
			setShowPresents(true);
			return;
		}

		if (window.localStorage.getItem("present-done") != null) {
			NAME_STORE.setState({ presentsDone: true });
			return;
		}

		const int = window.setInterval(() => {
			if (
				Math.random() < .1
				&& document.hasFocus() && document.visibilityState == "visible"
			) {
				setShowPresents(true);
				clearInterval(int);
			}
		}, 60_000*2);

		return () => {
			clearInterval(int);
		};
	}, []);

	return showPresents && isSinglePlayer && (
		<Suspense fallback={null}>
			<Presents name={name.value ?? null} end={() => {
				NAME_STORE.setState({ presentsDone: true });
				setShowPresents(false);
			}} />
		</Suspense>
	);
}

export function PresentCloser() {
	const x = useStore(NAME_STORE);
	return x.presentsDone && x.name != null && (
		<p>
			hope u enjoyed,{" "}
			<b>
				<RainbowText>{x.name}</RainbowText>
			</b>.
		</p>
	);
}

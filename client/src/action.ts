import { delay } from "@/shared/util";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "preact/hooks";

type ActionFn = (...args: never[]) => unknown;
type Params<Fn extends ActionFn> = Parameters<Fn> extends
	[...infer V, AbortSignal] ? V : Parameters<Fn>;
type ActionValue<Fn extends ActionFn> = Awaited<ReturnType<Fn>>;
type ActionState<Fn extends ActionFn> = {
	loading: boolean;
	error: string | null;
	value: ActionValue<Fn> | undefined;
	stop: () => void;
	reset: () => void;
};
export type Action<Fn extends ActionFn> = ActionState<Fn> & {
	start: (...args: Params<Fn>) => void;
};

function errorMessage(reason: unknown) {
	if (reason instanceof Error) return reason.message;
	return typeof reason === "string" ? reason : "Something went wrong";
}

type ActionOpts = {
	/** calls within throttle ms of previous will be delayed */
	throttleMs?: number;
	/** true if keep future calls even if a newer one has been start()ed
	 *
	 * only the last active call affects loading/value.
	 *
	 * error is no longer cleared on start, and old failures may show up */
	queue?: boolean;
};

function useActionState<Fn extends ActionFn>(
	fn: Fn,
	{ throttleMs, initiallyLoading, queue = false }: { initiallyLoading: boolean }
		& ActionOpts,
): Action<Fn> {
	const fnRef = useRef(fn);
	useLayoutEffect(() => {
		fnRef.current = fn;
	});
	const [loading, setLoading] = useState(initiallyLoading);
	const [error, setError] = useState<string | null>(null);
	const [value, setValue] = useState<ActionValue<Fn>>();
	const actionPromiseRef = useRef<Promise<void>>(Promise.resolve());
	const abortRef = useRef(new AbortController());
	const stop = useCallback(() => {
		abortRef.current.abort();
		const controller = new AbortController();
		abortRef.current = controller;
	}, []);
	useEffect(() => {
		stop();
		return () => {
			stop();
		};
	}, [stop]);
	const start = useCallback((...args: Params<Fn>) => {
		setLoading(true);
		if (!queue) {
			setError(null);
		}

		const abortSignal = abortRef.current.signal;
		const promise = actionPromiseRef.current.then(async () => {
			let ran = false;
			try {
				try {
					if (
						(actionPromiseRef.current != promise && !queue)
						|| abortSignal.aborted
					) return;
					ran = true;
					const result = await Promise.resolve(
						fnRef.current(
							...[...args, abortSignal] as Parameters<Fn>,
						) as ReturnType<Fn>,
					);

					// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- what?! how is this unnecessary
					if (actionPromiseRef.current != promise || abortSignal.aborted) {
						return;
					}

					setValue(result);
				} catch (reason) {
					console.error(reason);
					if (
						actionPromiseRef.current != promise && !queue || abortSignal.aborted
					) return;
					setError(errorMessage(reason));
					if (actionPromiseRef.current != promise) return;
				}
				setLoading(false);
			} finally {
				if (throttleMs != null && ran) {
					await delay(throttleMs);
				}
			}
		});

		actionPromiseRef.current = promise;
	}, [queue, throttleMs]);
	return {
		loading,
		error,
		value,
		start,
		stop,
		reset: useCallback(() => {
			stop();
			actionPromiseRef.current = Promise.resolve();
			setValue(undefined);
			setError(null);
			setLoading(false);
		}, [stop]),
	};
}

export function useAction<Fn extends ActionFn>(
	fn: Fn,
	opts: ActionOpts = {},
): Action<Fn> {
	return useActionState(fn, { ...opts, initiallyLoading: false });
}

export function useImmediateAction<Value>(
	fn: (() => Value) | ((abort: AbortSignal) => Value),
	deps: readonly unknown[],
	opts: ActionOpts = {},
): Action<() => Value> {
	const action = useActionState(fn, { ...opts, initiallyLoading: true });
	// Call sites are checked through exhaustive-deps.
	/* eslint-disable @eslint-react/exhaustive-deps -- The custom hook delegates its dependency list to callers. */
	useEffect(() => {
		action.start();
		return () => {
			action.stop();
		};
	}, deps);
	/* eslint-enable @eslint-react/exhaustive-deps */
	return action;
}

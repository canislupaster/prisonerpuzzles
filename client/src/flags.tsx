import { assertNotNull } from "@/shared/util";
import { type ComponentChildren, createContext } from "preact";
import { useCallback, useContext, useMemo } from "preact/hooks";
import z from "zod";
import { useStore } from "zustand";
import { CLIENT_STATE, useRoomUpdater } from "./api";

/** share the same updater for flags otherwise we just have a ton of unnecessary state, don't need loading etc here */
const FlagUpdaterContext = createContext<
	((flag: string, value: unknown) => void) | null
>(null);

export function FlagProvider({ children }: { children?: ComponentChildren }) {
	const { start: flagUpdate } = useRoomUpdater({ queue: true });
	return (
		<FlagUpdaterContext.Provider value={useCallback((flag, value) => {
			flagUpdate({ type: "setFlag", flag, value });
		}, [flagUpdate])}>
			{children}
		</FlagUpdaterContext.Provider>
	);
}

export function useFlag<T>(
	flag: string | null,
	schema: z.ZodType<NonNullable<T>>,
) {
	const update = assertNotNull(
		useContext(FlagUpdaterContext),
		"flag updater not available",
	);
	const flagValue = useStore(
		CLIENT_STATE,
		state => flag != null ? state.active()?.state.flags.get(flag) : undefined,
	);
	const parsed = useMemo(() => {
		if (flagValue == null || flag == null) return null;
		const res = schema.safeParse(flagValue);
		if (res.error) {
			console.error(`error decoding ${flag}: ${z.prettifyError(res.error)}`);
		}
		return res;
	}, [flagValue, flag, schema]);
	return [
		parsed?.data ?? null,
		useCallback((value: NonNullable<T> | null) => {
			if (flag != null) {
				update(flag, value == null ? null : schema.encode(value));
			}
		}, [flag, schema, update]),
	] as const;
}

export function useFlagDefault<T>(
	flag: string | null,
	schema: z.ZodType<NonNullable<T>>,
	fallback: T,
) {
	const [a, b] = useFlag(flag, schema);
	return [a ?? fallback, b] as const;
}

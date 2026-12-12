import z from "zod";
import type { ExecutionLimit, PocketPy } from "./pocketpy";
import { zodMap, zodSet } from "./util";

export const PYTHON_OBJECT = z.object({
	type: z.literal("object"),
	class: z.string(),
	ptr: z.int(),
}).readonly();

export type PythonObject = z.infer<typeof PYTHON_OBJECT>;

/** values that can be passed to python easily */
export type PythonSimpleValue = string | number | boolean | null | undefined | {
	type: "function";
	name: string;
	line: number;
} | { type: "dict"; map: ReadonlyMap<PythonSimpleValue, PythonSimpleValue> }
	| readonly PythonSimpleValue[] | PythonObject;

export const PYTHON_SIMPLE_VALUE: z.ZodType<PythonSimpleValue> = z.union([
	z.string(),
	z.undefined(),
	z.number(),
	z.boolean(),
	z.null(),
	PYTHON_OBJECT,
	z.object({ type: z.literal("function"), name: z.string(), line: z.int() })
		.readonly(),
	z.object({
		type: z.literal("dict"),
		map: zodMap(
			z.lazy(() => PYTHON_SIMPLE_VALUE),
			z.lazy(() => PYTHON_SIMPLE_VALUE),
		).readonly(),
	}),
	z.lazy(() => PYTHON_SIMPLE_VALUE).array().readonly(),
]);

export const PYTHON_EXCEPTION = z.object({
	type: z.literal("error"),
	name: z.string(),
	message: z.string(),
	traceback: z.string(),
}).readonly();

// assume modules aren't contained in themselves i guess
export const PYTHON_MODULE = z.object({
	type: z.literal("module"),
	name: z.string(),
	globals: zodMap(z.string(), PYTHON_SIMPLE_VALUE).readonly(),
}).readonly();

export type PythonModule = z.infer<typeof PYTHON_MODULE>;

/** also includes values from python */
export const PYTHON_VALUE = z.union([
	PYTHON_SIMPLE_VALUE,
	PYTHON_MODULE,
	PYTHON_EXCEPTION,
]);

export type PythonValue = z.infer<typeof PYTHON_VALUE>;

export const PYTHON_INFO = z.object({
	frames: z.object({
		name: z.string(),
		file: z.string(),
		line: z.number(),
		values: zodMap(z.string(), PYTHON_VALUE).readonly(),
		locations: zodMap(z.int(), zodMap(z.string(), z.boolean()).readonly())
			.readonly(),
		exceptions: PYTHON_VALUE.array().readonly(),
	}).readonly().array().readonly(),
	globals: zodMap(z.string(), PYTHON_VALUE).readonly(),
}).readonly();

export type PythonInfo = z.infer<typeof PYTHON_INFO>;

export const SINGLE_STATS = z.object({
	sumSteps: z.number(),
	sumSquareSteps: z.number(),
	count: z.number(),
}).readonly();

export type SingleStats = z.infer<typeof SINGLE_STATS>;

export const MESSAGE_FROM_PYTHON = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("stopped"),
		reason: z.literal(["breakpoint", "stop", "exception"]),
		info: PYTHON_INFO,
		state: z.unknown(),
	}),
	z.object({ type: z.literal("evalResult"), result: PYTHON_VALUE }),
	z.object({ type: z.literal("print"), text: z.string() }),
	z.object({
		type: z.literal("progress"),
		value: z.number().nullable(),
		lineStats: zodMap(z.int(), z.int()).readonly(),
		result: z.unknown(),
		state: z.unknown(),
	}),
]);

export type MessageFromPython = z.infer<typeof MESSAGE_FROM_PYTHON>;

export const STOP_SETTINGS = z.object({
	// line nos
	lines: zodSet(z.int()).readonly(),
	unhandledExceptions: z.boolean(),
	allExceptions: z.boolean(),
	slow: z.boolean().default(false),
}).readonly();

export type StopSettings = z.infer<typeof STOP_SETTINGS>;

export const MESSAGE_TO_PYTHON = z.discriminatedUnion("type", [
	z.object({ type: z.literal(["stop", "continue", "step"]) }),
	z.object({ type: z.literal("eval"), expr: z.string() }),
	z.object({ type: z.literal("stopSettings"), settings: STOP_SETTINGS }),
]);

export type MessageToPython = z.infer<typeof MESSAGE_TO_PYTHON>;

export class Stats<K> {
	map = new Map<K, SingleStats>();

	add(k: K, steps: number) {
		const numStats = {
			...this.map.get(k) ?? { sumSteps: 0, sumSquareSteps: 0, count: 0 },
		};
		numStats.count += 1;
		numStats.sumSteps += steps;
		numStats.sumSquareSteps += steps*steps;
		this.map.set(k, numStats);
	}
}

export type PuzzleHandler<T, R> = (
	opts: {
		readonly py: PocketPy;
		readonly code: string;
		result: R | null;
		readonly setProgress: (value: number) => void;
		state: T | null;
		seed: number;
	},
) => Promise<void>;

export const SWITCH_STATE = z.union([z.boolean(), z.int().min(0).max(2)]);

export type SwitchState = z.infer<typeof SWITCH_STATE>;

export const SIMPLE_SWITCH_STATE = z.object({
	id: z.int(),
	state: SWITCH_STATE,
	n: z.int(),
	visited: z.boolean().array().readonly(),
}).readonly();

export type SimplePuzzleState = z.infer<typeof SIMPLE_SWITCH_STATE>;

export const STATE_TRANSITION = z.discriminatedUnion("type", [
	z.object({ type: z.literal("signal") }).readonly(),
	z.object({
		type: z.literal("state"),
		state: z.int(),
		newSwitchState: z.boolean(),
	}).readonly(),
]);

export type StateTransition = z.infer<typeof STATE_TRANSITION>;

export const STATE_MAP = z.object({
	off: STATE_TRANSITION,
	on: STATE_TRANSITION,
	instance: z.int(),
}).readonly().array().readonly();

export type StateMap = z.infer<typeof STATE_MAP>;

export const PRISONER_COUNTS = [3, 5, 10, 20] as const;
export const LARGE_PRISONER_COUNTS = [10, 20, 30, 40] as const;
export const SWITCH_RESULT = zodMap(z.int(), SINGLE_STATS).readonly();

export type PuzzleInfo = {
	state: z.ZodType;
	result: z.ZodType;
	limit: ExecutionLimit;
};

const SIMPLE_SWITCH_INFO = {
	state: SIMPLE_SWITCH_STATE,
	result: SWITCH_RESULT,
	limit: { memoryLimitBytes: 1024*1024*1024, steps: 1e6 },
} as const satisfies PuzzleInfo;

export const PUZZLE_HANDLER_INFOS = {
	"switch-starts-off": SIMPLE_SWITCH_INFO,
	"switch-starts-random": SIMPLE_SWITCH_INFO,
	"switch-uniform-small": SIMPLE_SWITCH_INFO,
	"switch-uniform-tristate": SIMPLE_SWITCH_INFO,
	"switch-uniform-random": SIMPLE_SWITCH_INFO,
	"switch-adversarial": { ...SIMPLE_SWITCH_INFO, state: STATE_MAP },
} as const satisfies Record<string, PuzzleInfo>;

export const PUZZLE_HANDLER_NAMES = Object.keys(
	PUZZLE_HANDLER_INFOS,
) as PuzzleHandlerName[];

export type PuzzleHandlerName = keyof typeof PUZZLE_HANDLER_INFOS;

export type PuzzleTypes<K extends PuzzleHandlerName> = {
	state: z.output<typeof PUZZLE_HANDLER_INFOS[K]["state"]>;
	result: z.output<typeof PUZZLE_HANDLER_INFOS[K]["result"]>;
};

export function pythonValueToString(value: PythonValue): string {
	if (value === undefined) return "undefined";
	if (value === null) return "None";
	const truncate = (xs: readonly string[]) => {
		const vs = [];
		let l = 0;
		for (const x of xs) {
			l += x.length;
			if (l > 4000) {
				vs.push(`(${xs.length-vs.length} items)`);
				break;
			}
			vs.push(x);
		}
		return vs;
	};
	if (typeof value == "boolean") return value ? "True" : "False";
	if (typeof value == "string") return JSON.stringify(value);
	if (typeof value == "number") {
		if (Number.isNaN(value)) return "nan";
		if (value == Infinity) return "inf";
		if (value == -Infinity) return "-inf";
		return Object.is(value, -0) ? "-0.0" : `${value}`;
	}
	if ("type" in value) {
		if ("ptr" in value) {
			return `<${value.class} object at 0x${value.ptr.toString(16)}>`;
		}
		switch (value.type) {
			case "function":
				return `${value.name}() (line ${value.line})`;
			case "module":
				return `<module '${value.name}'>`;
			case "error":
				return `${value.name}: ${value.message}`;
			case "dict":
				return `{${
					truncate([...value.map].map(([key, item]) =>
						`${pythonValueToString(key)}: ${pythonValueToString(item)}`
					)).join(", ")
				}}`;
		}
	}
	return `[${truncate(value.map(pythonValueToString)).join(", ")}]`;
}

export function isPythonType<
	T extends "error" | "module" | "object" | "function" | "dict",
>(x: PythonValue, t: T): x is Extract<PythonValue, { type: T }> {
	return typeof x == "object" && x != null && "type" in x && x.type == t;
}

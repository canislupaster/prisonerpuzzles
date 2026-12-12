import z from "zod";

export class AppError extends Error {
	constructor(message: string, readonly code?: string) {
		super(message);
		this.name = "AppError";
	}
}

export function sentenceCase(value: string) {
	const words = value.replaceAll("_", " ");
	return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}

export function easeInOutQuart(x: number): number {
	return x < 0.5 ? 8*x*x*x*x : 1-Math.pow(-2*x+2, 4)/2;
}

export function fill<T>(len: number, v: T | ((idx: number) => T)): T[] {
	if (typeof v == "function") {
		return [...new Array(len) as unknown[]].map((_, i): T =>
			(v as ((idx: number) => T))(i)
		);
	}
	return [...new Array(len) as unknown[]].map(() => v);
}

export function assertNotNull<T>(x: T, message: string): NonNullable<T> {
	if (x == null) {
		throw new Error(message);
	}
	return x;
}

export function pickRandom<T>(items: readonly T[]): T {
	return assertNotNull(
		items[Math.floor(Math.random()*items.length)],
		"empty list",
	);
}

export function delay(ms: number, abort?: AbortSignal): Promise<boolean> {
	return new Promise<boolean>(res => {
		const tm = setTimeout(() => {
			res(true);
			abort?.removeEventListener("abort", cb);
		}, ms);
		const cb = () => {
			clearTimeout(tm);
			abort?.removeEventListener("abort", cb);
			res(false);
		};
		abort?.addEventListener("abort", cb);
	});
}

export const DATETIME = z.codec(z.iso.datetime(), z.date(), {
	decode: value => new Date(value),
	encode: value => value.toISOString(),
});

export function zodMap<K1, K2, V1, V2>(
	k: z.ZodType<K1, K2>,
	v: z.ZodType<V1, V2>,
) {
	return z.codec(z.tuple([k, v]).array(), z.map(z.output(k), z.output(v)), {
		decode: value => new Map(value),
		encode: value => [...value.entries()],
	});
}

export function zodSet<K1, K2>(k: z.ZodType<K1, K2>) {
	return z.codec(k.array(), z.set(z.output(k)), {
		decode: value => new Set(value),
		encode: value => [...value.values()],
	});
}

// https://stackoverflow.com/a/54071699
export function rgb2hsl(r: number, g: number, b: number) {
	const v = Math.max(r, g, b), c = v-Math.min(r, g, b), f = 1-Math.abs(v+v-c-1);
	const h = c && ((v == r) ? (g-b)/c : ((v == g) ? 2+(b-r)/c : 4+(r-g)/c));
	return [60*(h < 0 ? h+6 : h), f ? c/f : 0, (v+v-c)/2] as const;
}

// https://stackoverflow.com/a/54014428
export function hsl2rgb(h: number, s: number, l: number) {
	const a = s*Math.min(l, 1-l);
	const f = (n: number, k = (n+h/30)%12) =>
		(l-a*Math.max(Math.min(k-3, 9-k, 1), -1))*255;
	return [f(0), f(8), f(4)] as const;
}

// yeah i have zod but it's kinda inconvenient sometimes...
export function stringifyExtra(value: unknown) {
	return JSON.stringify(value, (_, v: unknown) => {
		if (v instanceof Map) return { __dtype: "map", value: [...v.entries()] };
		else if (v instanceof Set) {
			return { __dtype: "set", value: [...v.values()] };
		} else if (typeof v == "bigint") {
			return { __dtype: "bigint", value: v.toString() };
		}
		return v;
	});
}

export function parseExtra(str: string | null): unknown {
	return str == null ? null : JSON.parse(str, (_, v: unknown) => {
		if (v != null && typeof v == "object") {
			const v2 = v as { __dtype: "set"; value: [unknown][] } | {
				__dtype: "map";
				value: [unknown, unknown][];
			} | { __dtype: "bigint"; value: string } | { __dtype: undefined };
			if (v2.__dtype == "map") return new Map(v2.value);
			else if (v2.__dtype == "set") return new Set(v2.value);
			else if (v2.__dtype == "bigint") return BigInt(v2.value);
		}
		return v;
	});
}

export async function loadImage(src: string) {
	const image = new Image();
	const prom = new Promise<void>((res, rej) => {
		// it probably wont fail... whatever man
		image.onerror = () => {
			rej(new Error("Error loading image"));
		};
		image.onload = () => {
			res();
		};
	});
	image.src = src;
	await prom;
	return image;
}

import MainModuleFactory, {
	type MainModule as ImportedMainModule,
} from "#pocketpy-generated";
import {
	isPythonType,
	type MessageFromPython,
	type MessageToPython,
	type PythonInfo,
	type PythonModule,
	type PythonValue,
	type StopSettings,
} from "./puzzle-types";
import type { RecvQueue, SendQueue } from "./queue";
import { assertNotNull, fill } from "./util";

const isModuleValue = (x: PythonValue): x is PythonModule =>
	x != null && typeof x == "object" && "type" in x && "name" in x
	&& !("ptr" in x) && "globals" in x;

const SLOW_DELAY = 200;
const SLOW_UPDATE_EVERY_STEPS = 500;
const MAIN_FILENAME = "main.py";

// refine the type a little from addFunction: any
type MainModule = Readonly<
	Omit<ImportedMainModule, "addFunction"> & {
		addFunction(f: (...args: never[]) => unknown, signature: string): number;
	}
>;

// eslint-disable-next-line @typescript-eslint/naming-convention
declare const self: { value: unknown; executionLimitReached?: boolean };

export function fromCString(mod: MainModule, x: number) {
	// Filenames and print callback strings are borrowed from Pocketpy.
	return mod.UTF8ToString(x);
}

export function toCString(mod: MainModule, x: string) {
	return {
		ptr: mod.stringToNewUTF8(x) as number,
		[Symbol.dispose]() {
			mod._free(this.ptr);
		},
	};
}

export type CString = ReturnType<typeof toCString>;

export class PyRef {
	constructor(private readonly mod: MainModule, public readonly ptr: number) {}
	get value(): PythonValue {
		if (this.ptr == 0) return undefined;
		this.mod._js_from_py_ref(this.ptr);
		return self.value as PythonValue;
	}
}

export class PyException extends Error {
	constructor(
		public readonly excType: `${"Runtime" | "Value" | "Key" | "Type"}Error`,
		public readonly excMsg: string,
	) {
		super(`${excType}(${excMsg})`);
	}
}

function withResult(mod: MainModule, f: () => void) {
	const stackRef = mod._py_peek(0);
	self.executionLimitReached = false;
	try {
		f();
	} catch (err) {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		if (self.executionLimitReached) {
			throw new Error("Hit Python execution limits", { cause: err });
		}
		throw err;
	}

	if (mod._py_checkexc() != 0) {
		mod._js_from_exc();
		const value = self.value as PythonValue;
		mod._py_clearexc(stackRef);
		return value;
	}

	const retValue = (new PyRef(mod, mod._py_retval())).value;
	mod._py_gc_maybe_collect();
	return retValue;
}

/** most interactive errors should be caught via trace func, but e.g. syntax errors are produced before execution so get caught here */
export function throwIfPythonError(
	result: PythonValue,
): Exclude<PythonValue, { type: "error" }> {
	if (isPythonType(result, "error")) {
		throw new Error(
			`Python exception: ${result.name}(${result.message})\n${result.traceback}`,
		);
	}
	return result;
}

export type PythonOrRawValue = string | number | boolean | null | undefined | {
	type: "function";
	name: string;
	line: number;
} | ReadonlyMap<PythonOrRawValue, PythonOrRawValue>
	| readonly PythonOrRawValue[] | PyRef;

export function pushPythonValue(
	mod: MainModule,
	value: PythonOrRawValue,
): number {
	const outValue = mod._py_pushtmp();
	if (outValue == 0) throw new Error("failed to allocate value");

	if (typeof value == "string") {
		using str = toCString(mod, value);
		mod._py_newstr(outValue, str.ptr);
	} else if (typeof value == "number" && Number.isSafeInteger(value)) {
		mod._py_newint(outValue, BigInt(value));
	} else if (typeof value == "number") {
		mod._py_newfloat(outValue, value);
	} else if (typeof value == "boolean") {
		mod._py_newbool(outValue, Number(value));
	} else if (value === undefined) {
		mod._py_newnil(outValue);
	} else if (value === null) {
		mod._py_newnone(outValue);
	} else if (value instanceof Map) {
		mod._py_newdict(outValue);
		for (
			const [key, item] of value as ReadonlyMap<
				PythonOrRawValue,
				PythonOrRawValue
			>
		) {
			const keyRef = pushPythonValue(mod, key);
			const itemRef = pushPythonValue(mod, item);
			mod._py_dict_setitem(outValue, keyRef, itemRef);
			mod._py_pop();
			mod._py_pop();
		}
	} else if (Array.isArray(value)) {
		mod._py_newlist(outValue);
		for (const item of value as readonly PythonOrRawValue[]) {
			const itemRef = pushPythonValue(mod, item);
			mod._py_list_append(outValue, itemRef);
			mod._py_pop();
		}
	} else if (value instanceof PyRef) {
		mod._js_copy_py_value(outValue, value.ptr);
	} else {
		throw new Error(
			`Value ${JSON.stringify(value)} cannot be encoded in Python`,
		);
	}

	return outValue;
}

export type MessageQueue = {
	fromPython: SendQueue<MessageFromPython>;
	toPython: RecvQueue<MessageToPython>;
};

export function makeFunction(
	mod: MainModule,
	f: (argv: PyRef[]) => PythonOrRawValue,
) {
	const ptr = mod.addFunction((argc: number, argv: number): number => {
		try {
			const res = f(
				fill<PyRef>(argc, i => new PyRef(mod, mod._js_py_arg(argv, i))),
			);
			mod._js_copy_py_value(mod._py_retval(), pushPythonValue(mod, res));
			mod._py_pop();
			return 1;
		} catch (err) {
			using excType = toCString(
				mod,
				err instanceof PyException ? err.excType : "RuntimeError",
			);
			console.error("Python bound function error", err);
			using message = toCString(
				mod,
				err instanceof PyException ? err.excMsg : "Internal error",
			);
			const type = mod._py_gettype(0, mod._py_name(excType.ptr));
			return mod._js_make_exception(
				type == 0 ? mod._js_runtime_error_type() : type,
				message.ptr,
			);
		}
	}, "iip");

	return {
		ptr,
		[Symbol.dispose]: () => {
			mod.removeFunction(ptr);
		},
	};
}

/** see pocketpy/include/pocketpy/pocketpy.h. should match enum */
export const COMPILE_MODES = ["exec", "eval", "single", "reload"] as const;

export type ExecutionLimit = Readonly<
	{ steps: number; memoryLimitBytes: number }
> | null;

export type PocketPyOpts = {
	stopSettings: StopSettings | null;
	readonly messageQueue: MessageQueue | null;
	readonly executionLimit: ExecutionLimit;
	readonly raiseOnExecutionLimit: boolean;
	readonly getState: () => unknown;
	readonly sendUpdate: () => void;
	readonly lineStats: Map<number, number> | null;
};

export class PocketPy {
	private readonly traceFuncPtr: number;
	private readonly printFuncPtr: number;
	private readonly fileNameString: CString;
	private stopState: "run" | "stop" | "step" = "run";
	private numSlowSteps = 0;
	/** dont stop on breakpoint at the same line in a row */
	private depth: number = 0;
	private lastStoppedLine: { line: number; depth: number } | null = null;

	constructor(
		public readonly c: MainModule,
		private readonly opt: PocketPyOpts,
	) {
		this.fileNameString = toCString(this.c, MAIN_FILENAME);
		this.traceFuncPtr = this.c.addFunction(() => {
			this.traceFunctionCallback();
		}, "v");
		this.printFuncPtr = this.c.addFunction((value: number) => {
			this.opt.messageQueue?.fromPython.sendSync({
				type: "print",
				text: fromCString(this.c, value),
			});
		}, "vp");
	}

	private handleMessage(message: MessageToPython) {
		if (message.type == "stopSettings") {
			this.opt.stopSettings = message.settings;
		} else if (message.type == "stop") {
			this.stopState = "stop";
		} else if (message.type == "continue") {
			this.stopState = "run";
		} else if (message.type == "step") {
			this.stopState = "step";
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		} else if (message.type == "eval") {
			// strongly inspired by pocketpy/src/debugger/dap.c
			const res = withResult(this.c, () => {
				using evalStr = toCString(this.c, "eval");
				this.c._py_push(this.c._py_getbuiltin(this.c._py_name(evalStr.ptr)));
				this.c._py_pushnil();
				pushPythonValue(this.c, message.expr);
				this.c._py_newglobals(this.c._py_pushtmp());
				this.c._py_newlocals(this.c._py_pushtmp());
				this.c._py_vectorcall(3, 0);
			});
			this.opt.messageQueue?.fromPython.sendSync({
				type: "evalResult",
				result: res,
			});
		} else {
			message.type satisfies never;
		}
	}

	private traceFunctionCallback() {
		const queue = assertNotNull(
			this.opt.messageQueue,
			"should be a message queue if trace handler registered",
		);
		const frameInfo = self.value as {
			frame: number;
			type: "push" | "pop" | "line" | "error";
		};

		queue.toPython.recvSync().forEach(msg => {
			this.handleMessage(msg);
		});

		if (frameInfo.type == "push") this.depth++;
		else if (frameInfo.type == "pop") this.depth--;

		if (
			frameInfo.type != "line" && frameInfo.type != "error"
			&& this.stopState != "stop"
		) {
			return;
		}

		// only stop in our file, even if requested...
		const file = fromCString(
			this.c,
			this.c._js_frame_get_filename(frameInfo.frame),
		);
		if (file != MAIN_FILENAME) return;

		const line = this.c._js_frame_get_line(frameInfo.frame);
		// Occurs if we just entered the file (I think).
		if (line == 0) return;

		this.opt.lineStats?.set(line, (this.opt.lineStats.get(line) ?? 0)+1);
		const hasExceptionHandler = this.c._js_any_frame_has_exception_handlers(
			frameInfo.frame,
		);

		if (this.opt.stopSettings == null) return;
		const isException = frameInfo.type == "error"
			&& (this.opt.stopSettings.allExceptions
				|| (this.opt.stopSettings.unhandledExceptions && !hasExceptionHandler));

		if (
			this.depth == this.lastStoppedLine?.depth
			&& line != this.lastStoppedLine.line
		) {
			this.lastStoppedLine = null;
		}

		const isBreakpointOrStep =
			(this.opt.stopSettings.lines.has(line)
				&& (line != this.lastStoppedLine?.line
					|| this.depth != this.lastStoppedLine.depth))
			|| this.stopState == "stop"
			|| this.stopState == "step";

		if (!isException && !isBreakpointOrStep) {
			if (
				this.opt.stopSettings.slow
				&& ++this.numSlowSteps == SLOW_UPDATE_EVERY_STEPS
			) {
				this.numSlowSteps = 0;
				this.opt.sendUpdate();
				queue.toPython.waitSync(SLOW_DELAY).forEach(msg => {
					this.handleMessage(msg);
				});
			}

			return;
		}

		this.lastStoppedLine = isBreakpointOrStep
			? { line, depth: this.depth }
			: null;

		const frameInfos: PythonInfo["frames"][number][] = [];
		let top = frameInfo.frame;
		while (top != 0) {
			const locals = new PyRef(this.c, this.c._js_frame_push_locals(top)).value;
			this.c._py_pop();
			if (!(locals instanceof Map)) {
				throw new Error("expected locals to be a map");
			}
			const locationsMap =
				new PyRef(this.c, this.c._js_frame_get_locations(top)).value;
			if (!(locationsMap instanceof Map)) {
				throw new Error("expected locations to be a map");
			}

			const exceptions: PythonValue[] = fill(
				this.c._js_frame_get_exception_count(top),
				i => {
					const exc = this.c._js_frame_get_exception(top, i);
					if (exc != 0) return new PyRef(this.c, exc).value;
				},
			).filter(x => x !== undefined);
			if (top == frameInfo.frame && frameInfo.type == "error") {
				this.c._js_from_exc();
				exceptions.unshift(self.value as PythonValue);
				this.c._py_clearexc(0);
			}

			frameInfos.push({
				file: fromCString(this.c, this.c._js_frame_get_filename(top)),
				name: fromCString(this.c, this.c._js_frame_get_name(top)),
				line: this.c._js_frame_get_line(top),
				exceptions,
				values: locals,
				locations: locationsMap,
			});
			top = this.c._js_frame_get_back(top);
		}
		const globalsRef = this.c._js_frame_push_globals(frameInfo.frame);
		const globalsValue = new PyRef(this.c, globalsRef).value;
		this.c._py_pop();
		const globalsMap = isModuleValue(globalsValue)
			? globalsValue.globals
			: globalsValue;
		if (!(globalsMap instanceof Map)) {
			throw new Error("expected globals to be a map");
		}

		const info: PythonInfo = { frames: frameInfos, globals: globalsMap };
		queue.fromPython.sendSync({
			type: "stopped",
			info,
			state: this.opt.getState(),
			reason: this.stopState == "run"
				? (isException ? "exception" : "breakpoint")
				: "stop",
		});

		this.stopState = "stop";
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		while (this.stopState == "stop") {
			queue.toPython.waitSync(null).forEach(msg => {
				this.handleMessage(msg);
			});
		}
	}

	static async create(opt: Readonly<PocketPyOpts>) {
		// each page is 64kb
		// https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/Memory/Memory
		const wasmMemory = new WebAssembly.Memory({
			initial: 32*1024*1024/65536,
			maximum: opt.executionLimit
				? Math.ceil(opt.executionLimit.memoryLimitBytes/65536)
				: 2*1024*1024*1024/65536, // 2 GB
		});

		const mod = await MainModuleFactory({ wasmMemory });
		mod._py_initialize();
		return new PocketPy(mod, opt);
	}

	createVm({ randomSeed }: { randomSeed?: bigint } = {}) {
		const vm = this.c._py_createvm();
		console.debug(`created VM ${vm}`);

		const switchTo = () => {
			this.c._py_switchvm(vm);
			// kinda a bad place to put this, meh
			this.lastStoppedLine = null;
		};
		switchTo();

		if (randomSeed != null) {
			this.c._pk__add_module_random(randomSeed);
		}

		if (this.opt.executionLimit != null) {
			this.c._py_set_limit(
				BigInt(this.opt.executionLimit.steps),
				this.opt.raiseOnExecutionLimit ? 1 : 0,
			);
		}

		if (this.opt.messageQueue != null) {
			this.c._py_sys_settrace_js(this.traceFuncPtr);
			this.c._js_set_printer(this.printFuncPtr);
		}

		const pyName = (name: string) => {
			using namePtr = toCString(this.c, name);
			return this.c._py_name(namePtr.ptr);
		};

		return {
			setGlobal: (name: string, value: PythonOrRawValue) => {
				switchTo();
				const top = pushPythonValue(this.c, value);
				this.c._py_setglobal(pyName(name), top);
				this.c._py_pop();
			},
			getGlobal: (name: string): PyRef => {
				switchTo();
				const ref = this.c._py_getglobal(pyName(name));
				return new PyRef(this.c, ref);
			},
			run: (source: string, mode: (typeof COMPILE_MODES)[number]) => {
				switchTo();
				using sourceString = toCString(this.c, source);
				return withResult(this.c, () =>
					this.c._py_exec(
						sourceString.ptr,
						this.fileNameString.ptr,
						COMPILE_MODES.indexOf(mode),
						0, /*is_dynamic*/
					));
			},
			call: (
				name: string,
				...args: readonly PythonOrRawValue[]
			): PythonValue => {
				switchTo();
				const ref = this.c._py_getglobal(pyName(name));
				if (ref == 0) throw new Error(`${name} does not exist`);
				return withResult(this.c, () => {
					this.c._py_push(ref);
					this.c._py_pushnil();
					for (const value of args) {
						pushPythonValue(this.c, value);
					}
					this.c._py_vectorcall(args.length, 0);
				});
			},
			[Symbol.dispose]: () => {
				switchTo();
				console.debug(`destroying VM ${vm}`);
				this.c._freevm();
			},
		};
	}

	[Symbol.dispose]() {
		this.c._py_finalize();
		this.fileNameString[Symbol.dispose]();
		this.c.removeFunction(this.traceFuncPtr);
		this.c.removeFunction(this.printFuncPtr);
	}
}

export type PocketPyVm = ReturnType<PocketPy["createVm"]>;

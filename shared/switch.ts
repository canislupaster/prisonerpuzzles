import z from "zod";
import {
	makeFunction,
	type PocketPy,
	type PocketPyVm,
	PyException,
	PyRef,
	throwIfPythonError,
	toCString,
} from "./pocketpy";
import {
	isPythonType,
	LARGE_PRISONER_COUNTS,
	PRISONER_COUNTS,
	type PuzzleHandler,
	type PuzzleHandlerName,
	pythonValueToString,
	type SimplePuzzleState,
	type SingleStats,
	type StateMap,
	type StateTransition,
	Stats,
	type SwitchState,
} from "./puzzle-types";
import { RNG } from "./rng";
import { assertNotNull, fill } from "./util";

type PrisonerCountKey =
	(typeof PRISONER_COUNTS | typeof LARGE_PRISONER_COUNTS)[number];

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const SIMPLE_PUZZLE_TYPES = [
	"switch-starts-off",
	"switch-starts-random",
	"switch-uniform-small",
	"switch-uniform-tristate",
	"switch-uniform-random",
] satisfies PuzzleHandlerName[];

type AdaptiveRef = {
	current: Readonly<{ lastSeed: number; lastSteps: number }> | null;
};

async function runSimplePuzzle(
	stats: Stats<PrisonerCountKey>,
	seed: number,
	adaptive: AdaptiveRef,
	type: typeof SIMPLE_PUZZLE_TYPES[number],
	interact: (
		state: SimplePuzzleState,
		includeId: boolean,
	) => Promise<Readonly<{ stop: boolean; state: SimplePuzzleState["state"] }>>,
) {
	const originalRng = new RNG(seed);
	const mode = type == "switch-uniform-random"
		? "uniform"
		: originalRng.pick(
			[
				"uniform",
				"waitUntilStable",
				"ordered",
				...adaptive.current ? ["adaptive"] as const : [],
			] as const,
		);

	const rng = new RNG(
		(mode == "adaptive"
			? assertNotNull(adaptive.current, "adaptive").lastSeed
			: seed)^1234,
	);

	const n = type == "switch-uniform-small"
		? 3
		: rng.pick(
			type == "switch-uniform-random" ? LARGE_PRISONER_COUNTS : PRISONER_COUNTS,
		);
	const visited = fill(n, false);
	const strategyIsUniform = type.startsWith("switch-uniform");
	let value: SwitchState = type == "switch-uniform-tristate"
		? 0
		: type != "switch-starts-random"
		? false
		: rng.next()%2 == 0;

	let steps = 0;
	let last: SwitchState;
	const order = rng.shuffle(fill(n, i => i));
	let cur = assertNotNull(order[0], "n > 0");
	let limit = mode == "ordered" ? 0 : n-1;
	const waitUntilStable = mode != "uniform";
	let nVisited = 0;

	if (mode == "adaptive") {
		const a = originalRng.nextRange(0, n-1),
			b = (originalRng.nextRange(0, n-2)+a)%n;
		if (order[a] == null || order[b] == null) throw new Error("a,b < n");
		order[a] = order[b];
	}

	let cont = true;
	while (cont) {
		for (let i = 0; i < 200; i++) {
			last = value;
			const { stop, state } = await interact({
				id: cur,
				state: value,
				n,
				visited,
			}, !strategyIsUniform);
			if (!assertNotNull(visited[cur], "cur<n")) {
				visited[cur] = true;
				nVisited++;
			}
			value = state;
			steps++;
			if (stop) {
				cont = false;
			}

			if (!waitUntilStable || last == value) break;
		}

		if (nVisited == limit+1 && rng.next()%5 == 0 && limit < n-1) {
			limit++;
		}

		const i = rng.nextRange(0, limit);
		cur =
			mode == "adaptive"
				&& steps
					> assertNotNull(adaptive.current, "mode==adaptive").lastSteps+10
				? i
				: assertNotNull(order[i], "limit < n");
	}

	if (visited.some(x => !x)) {
		throw new Error("One or more prisoners have not been visited!");
	}

	if (mode == "uniform") {
		stats.add(n, steps);
	}

	adaptive.current = { lastSeed: seed, lastSteps: steps };
}

function simpleInteraction(
	{ vm, input }: {
		vm: PocketPyVm;
		input: Readonly<
			{ id: number | null; state: SimplePuzzleState["state"]; n: number }
		>;
	},
) {
	if (input.id != null) {
		vm.setGlobal("id", input.id);
	}
	vm.setGlobal("state", input.state);
	vm.setGlobal("n", input.n);
	const stop = throwIfPythonError(vm.call("enter")) as unknown;
	const state = vm.getGlobal("state").value as unknown;
	if (typeof stop != "boolean") {
		throw new Error("Returned value is not a boolean");
	}
	const parsed =
		(typeof input.state == "boolean" ? z.boolean() : z.int().min(0).max(2))
			.safeParse(state);
	if (parsed.data == null) {
		throw new Error(`Invalid returned state: ${z.prettifyError(parsed.error)}`);
	}
	return { state: parsed.data, stop };
}

export function makeSimplePuzzle(
	type: typeof SIMPLE_PUZZLE_TYPES[number],
): PuzzleHandler<SimplePuzzleState, ReadonlyMap<number, SingleStats>> {
	return async opt => {
		const stats = new Stats<PrisonerCountKey>();
		opt.result = stats.map;

		const end = 50;
		let step = 0;
		const adaptive: AdaptiveRef = { current: null };
		for (let i = 0; i < end; opt.seed++, i++) {
			console.log(`running ${opt.seed}`);
			const vms = new Map<number, PocketPyVm>();
			try {
				await runSimplePuzzle(
					stats,
					opt.seed,
					adaptive,
					type,
					async (state, includeId) => {
						opt.state = state;
						let vm = vms.get(state.id);
						if (!vm) {
							vm = opt.py.createVm({
								randomSeed: type == "switch-uniform-random"
									? BigInt(opt.seed^state.id)
									: undefined,
							});

							vms.set(state.id, vm);

							vm.setGlobal("state", null);
							if (includeId) {
								vm.setGlobal("id", state.id);
							}
							vm.setGlobal("n", state.n);
							throwIfPythonError(vm.run(opt.code, "exec"));
						}

						if (step++%500 == 0) {
							opt.setProgress((i+1)/end);
						}

						return simpleInteraction({
							vm,
							input: { ...state, ...!includeId ? { id: null } : {} },
						});
					},
				);
			} finally {
				vms.values().forEach(x => {
					x[Symbol.dispose]();
				});
			}
		}

		opt.setProgress(1);
	};
}

type StateArray = (readonly [StateTransition, StateTransition])[];

function runAdversarialPuzzle(
	py: PocketPy,
	setStates: (states: StateMap) => void,
	n: number,
	stateMap: Readonly<StateArray>,
	code: string,
) {
	using vm = py.createVm();

	const c = py.c;
	using typeName = toCString(c, "Prisoner");
	const typeId = c._py_newtype(typeName.ptr, 1, 0, 0);

	const prisonerInstanceToState = new Map<number, number>();
	const prisonerStateToInstance = new Map<number, PyRef>();

	using stack = new DisposableStack();
	const objPtr = (ref: PyRef) => {
		const v = ref.value;
		if (!isPythonType(v, "object")) {
			throw new PyException("TypeError", "Expected Prisoner instance");
		}
		return v.ptr;
	};

	const nextFn = stack.use(makeFunction(c, args => {
		const arg = args[1]?.value;
		if (args.length != 2 || !args[0] || typeof arg != "boolean") {
			throw new PyException("ValueError", "Expected one boolean as argument");
		}
		const ptr = objPtr(args[0]);
		const res = prisonerInstanceToState.get(ptr);
		if (res == null) {
			throw new PyException("TypeError", "Expected to be called on a prisoner");
		}

		const transition = assertNotNull(stateMap[res], "should be valid prisoner");
		const result = transition[arg ? 1 : 0];
		return result.type == "state"
			? [
				assertNotNull(
					prisonerStateToInstance.get(result.state),
					"should be a vaild graph",
				),
				result.newSwitchState,
			]
			: null;
	}));
	using nextFnName = toCString(c, "next");
	c._py_bindmethod(typeId, nextFnName.ptr, nextFn.ptr);

	for (const name of ["__eq__", "__ne__"] as const) {
		using fnName = toCString(c, name);
		const fn = stack.use(makeFunction(c, args => {
			if (!args[0] || !args[1]) {
				throw new PyException("ValueError", "Expected two arguments");
			}

			const ptr1 = objPtr(args[0]);
			const ptr2 = objPtr(args[1]);
			const a = prisonerInstanceToState.get(ptr1);
			const b = prisonerInstanceToState.get(ptr2);

			if (a == null || b == null) {
				throw new PyException(
					"TypeError",
					"Expected both arguments to be prisoners",
				);
			}

			return name == "__eq__" ? a == b : a != b;
		}));

		c._py_bindmagic(typeId, c._py_name(fnName.ptr), fn.ptr);
	}

	for (let i = 0; i < stateMap.length; i++) {
		const instance = c._py_pushtmp();
		c._py_newobject(instance, typeId, 0, 0);
		prisonerInstanceToState.set(objPtr(new PyRef(c, instance)), i);
		prisonerStateToInstance.set(i, new PyRef(c, instance));
	}

	setStates(
		stateMap.map((v, i) => ({
			off: v[0],
			on: v[1],
			instance: objPtr(
				assertNotNull(
					prisonerStateToInstance.get(i),
					"instances for states in statemap should be created",
				),
			),
		})),
	);

	vm.setGlobal("n", n);
	vm.setGlobal("prisoner", prisonerStateToInstance.get(0));
	throwIfPythonError(vm.run(code, "exec"));

	const res = throwIfPythonError(vm.call("solve"));
	const resNums = z.int().min(0).max(n-1).array().safeParse(res);
	if (resNums.data == null) {
		throw new Error(
			`Expected solve to return a list of integers in [0, ${n}), got ${
				pythonValueToString(res)
			}`,
		);
	}

	return resNums.data;
}

function makeBigGraph(seed: number): StateArray {
	let i = 1;
	const rng = new RNG(seed);
	const ret: StateArray = [];

	// so i thought they would be more symmetric, but producers and consumers are a bit different
	// max = null means it's a producer and flips to + at least min times
	// max != null means it's a consumer and needs at most that many external flips to signal the end
	// (producers can signal too, it doesn't matter)
	//
	// paths are misc sequences of states, always decrements consumers when something unexpected happens, no effect on producers
	// cycles are at least 1 node where stuff is locked until produce/consume happens
	const subgraph = (
		{ prev, cycleTo = [], forceCycle = false, signal, min, max }: {
			min: number;
			max: number | null;
			prev: boolean;
			signal: boolean;
			cycleTo?: number[];
			forceCycle?: boolean;
		},
	): number => {
		const ty = forceCycle
			? "cycle"
			: !prev
			? "path"
			: rng.nextFloat() > 0.1
			? "cycle"
			: "path";

		const p = rng.nextFloat();
		const nodes = fill(p < .5 ? 1 : p < .7 ? 2 : p < .95 ? 3 : 4, () => i++);
		const terminals: [number[], number[]] = [[], []];
		const maxTerminals = rng.nextRange(
			min == 0 ? 0 : 1,
			min == 0 ? 2 : max == null ? 3 : 2,
		);

		const newCycleTo = max == null ? [...cycleTo, ...nodes] : [];
		const getTerminal = (newPrev: boolean) => {
			const i = rng.nextRange(0, maxTerminals-1);
			const j = newPrev ? 1 : 0;

			terminals[j][i] ??=
				rng.nextRange(0, 5) <= 3 && (ty == "cycle" || min == 0)
					&& newCycleTo.length > 0
					? rng.pick(newCycleTo)
					: subgraph({
						min: Math.max(min-(ty == "path" ? 0 : 1), 0),
						max: max == null ? null : max-1,
						prev: newPrev,
						cycleTo: newCycleTo,
						signal,
					});

			return terminals[j][i];
		};

		if (max != null) {
			cycleTo.push(...newCycleTo, ...nodes);
		}

		nodes.forEach((x, i) => {
			const left: StateTransition = {
				type: "state",
				state: assertNotNull(nodes[(i+1)%nodes.length], "nodes not empty"),
				newSwitchState: ty == "cycle" ? true : rng.nextRange(0, 1) == 0,
			};
			// still have to produce data here... again paths are bullshit, but cycles are where progress is made
			const rightState = ty == "cycle" && max == null && min > 0
				? true
				: rng.nextRange(0, 1) == 0;
			const right: StateTransition =
				max == 0
					|| min == 0 && (rng.nextRange(0, 4) == 0 || maxTerminals == 0)
						&& signal
					? { type: "signal" }
					: {
						type: "state",
						state: getTerminal(rightState),
						newSwitchState: rightState,
					};

			if (i+1 == nodes.length && ty == "path") {
				ret[x] = [right, right];
			} else {
				if (ty == "cycle" && !prev) {
					throw new Error("generating cycle and prev = false");
				}
				ret[x] = prev ? [right, left] : [left, right];
			}

			prev = left.newSwitchState;
		});

		return assertNotNull(nodes[0], "nodes nonempty");
	};

	const invert = (x: StateTransition): StateTransition =>
		x.type == "state" ? { ...x, newSwitchState: !x.newSwitchState } : x;

	const reverse = (root: number, vis = new Set()) => {
		if (vis.has(root)) return root;
		vis.add(root);

		const [a, b] = assertNotNull(ret[root], "root in graph");
		ret[root] = [invert(b), invert(a)];
		for (const x of [a, b]) {
			if (x.type == "state") {
				reverse(x.state, vis);
			}
		}

		return root;
	};

	const max = rng.nextRange(5, 15);
	type X = { min: number; max: number | null; signal: boolean };
	let [a, b]: [X, X] = [{
		min: max,
		max: null,
		signal: rng.nextRange(0, 1) == 0,
	}, { min: rng.nextRange(1, max), signal: true, max }];
	if (rng.nextRange(0, 1) == 0) {
		[a, b] = [b, a];
	}

	ret[0] = [{
		type: "state",
		state: subgraph({ ...a, prev: true, forceCycle: true }),
		newSwitchState: true,
	}, {
		type: "state",
		state: reverse(subgraph({ ...b, prev: true })),
		newSwitchState: true,
	}] as const;

	return ret;
}

/** just make the graph a bit more confusing because it's more painful to do this when generating (like i tried above, it's terrible! maybe i'll split up these phases later)
 *
 * if i didn't do this the edge case would be n=1, at least this way there's some "volume", though it isn't much...
 */
function complexify(states: Readonly<StateArray>, seed: number) {
	const rng = new RNG(seed);
	for (let it = 0; it < 10; it++) {
		const idxes = rng.shuffle(states.map((_, i) => i)).slice(0, 100);
		for (const idx of idxes) {
			if (!states[idx]) throw new Error("idx in states");
			if (rng.nextRange(0, 1) == 0) {
				// split
				const newIdx = states.length;
				const up = (v: StateTransition) => {
					if (v.type == "signal") return v;
					return {
						...v,
						state: v.state == idx && rng.nextRange(0, 1) == 0
							? newIdx
							: v.state,
					};
				};
				states = [
					...states.map(([a, b]) => [up(a), up(b)] as const),
					states[idx],
				];
			} else if (idx > 0) {
				// delay
				states = [
					...states.with(idx, [{
						type: "state",
						state: states.length,
						newSwitchState: false,
					}, { type: "state", state: states.length, newSwitchState: true }]),
					states[idx],
				];
			}
		}
	}
	return states;
}

/** only valid if n is odd ig */
function makeSmallGraph(seed: number, n: number): Readonly<StateArray> {
	const ret: StateArray = [];
	// do nothing
	ret[1] = [{ type: "state", state: 1, newSwitchState: false }, {
		type: "state",
		state: 1,
		newSwitchState: true,
	}];
	if (n%2 == 1) {
		ret[0] = [{ type: "state", state: 2, newSwitchState: true }, {
			type: "state",
			state: 1,
			newSwitchState: false,
		}];
		ret[2] = [{ type: "signal" }, {
			type: "state",
			state: 2,
			newSwitchState: true,
		}];
	} else {
		ret[0] = [{ type: "state", state: 1, newSwitchState: true }, {
			type: "state",
			state: 2,
			newSwitchState: false,
		}];
		ret[2] = [{ type: "state", state: 2, newSwitchState: false }, {
			type: "signal",
		}];
	}
	return complexify(ret, seed);
}

/** unique (for 4 states) counterexample to just stepping first 2/3 prisoners repeatedly.
 *
 * found via a handwritten brute force using SSCs. sadly couldn't come up with my  */
function createCounterExample(seed: number): Readonly<StateArray> {
	const states: StateArray = [[{
		type: "state",
		state: 2,
		newSwitchState: true,
	}, { type: "state", state: 1, newSwitchState: false }], [{
		type: "state",
		state: 1,
		newSwitchState: false,
	}, { type: "state", state: 1, newSwitchState: true }], [{
		type: "state",
		state: 1,
		newSwitchState: true,
	}, { type: "state", state: 3, newSwitchState: false }], [{ type: "signal" }, {
		type: "state",
		state: 1,
		newSwitchState: false,
	}]];
	return complexify(states, seed);
}

function validateResult(
	sequence: number[],
	n: number,
	states: Readonly<StateArray>,
) {
	let state = false;
	const prisoners = fill(n, 0);
	const visited = new Set();
	for (const i of sequence) {
		const to: StateTransition =
			assertNotNull(
				states[assertNotNull(prisoners[i], "sequence should be in range")],
				"valid graph",
			)[state ? 1 : 0];

		visited.add(i);
		if (to.type == "signal") {
			return visited.size >= n ? "Everyone has visited the room" : null;
		}

		prisoners[i] = to.state;
		state = to.newSwitchState;
	}
	return "Nobody has signalled";
}

export function makeAdversaryPuzzle(
	_type: "switch-adversarial",
): PuzzleHandler<StateMap, ReadonlyMap<number, SingleStats>> {
	return async opt => {
		const stats = new Stats<PrisonerCountKey>();
		opt.result = stats.map;
		const k = 100;
		for (let i = 0; i < k; i++) {
			for (const n of PRISONER_COUNTS.filter(x => x >= 4)) {
				const random = new RNG(opt.seed+12345).nextRange(0, 10);
				const states = random == 0
					? makeSmallGraph(opt.seed, n)
					: random == 1
					? createCounterExample(opt.seed)
					: makeBigGraph(opt.seed);

				const res = runAdversarialPuzzle(
					opt.py,
					states => {
						opt.state = states;
					},
					n,
					states,
					opt.code,
				);
				const valid = validateResult(res, n, states);
				if (valid != null) {
					throw new Error(`Invalid solution: ${valid}`);
				}
				opt.setProgress((i+1)/k);
				stats.add(n, res.length);
			}

			opt.seed++;
		}
	};
}

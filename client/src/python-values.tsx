import {
	isPythonType,
	type PythonSimpleValue,
	type PythonValue,
	pythonValueToString,
} from "@/shared/puzzle-types";
import clsx from "clsx";
import { ChevronDown, ChevronUp } from "lucide-preact";
import { type ComponentChildren, createContext } from "preact";
import { useContext, useState } from "preact/hooks";

export const FormatterContext = createContext<
	((x: PythonValue) => ComponentChildren) | undefined
>(undefined);

export function showPythonValue(x: PythonValue) {
	return x !== undefined && !isPythonType(x, "function");
}

// kinda dumb, will keep stuff inside open after closing and opening
type OpenState = {
	open: boolean;
	state: ReadonlyMap<string | number | boolean, OpenState>;
};
type UseOpenState = Readonly<
	{
		open: boolean;
		set: (open: boolean) => void;
		get: (x: string | number | boolean) => UseOpenState;
	}
>;

export function useOpenState(): UseOpenState {
	const defaultOpenState = () => ({ open: false, state: new Map() });
	const [state, setState] = useState<OpenState>(defaultOpenState);
	const access = (
		x: OpenState,
		update: (x: OpenState) => void,
	): UseOpenState => ({
		open: x.open,
		set: y => {
			update({ ...x, open: y });
		},
		get: k => {
			const v = x.state.get(k) ?? defaultOpenState();
			return access(v, updated => {
				update({ ...x, state: new Map(x.state).set(k, updated) });
			});
		},
	});
	return access(state, setState);
}

export function PythonValueView(
	{ name, value, open, inside = false }: {
		name?: string;
		value: PythonValue;
		open: UseOpenState;
		inside?: boolean;
	},
) {
	const renderContainer = (
		left: string,
		right: string,
		data: ReadonlyMap<PythonSimpleValue, PythonSimpleValue>,
	) => {
		const limit = 200;
		const ko = new Map<string, { count: number }>();
		return (
			<span className="text-(--editor-bright)">
				{left}
				{data.size > 0
					? (open.open
						? (
							<>
								<br />
								{[...data].slice(0, limit).map(([k, v]) => {
									const str = pythonValueToString(k);
									// this key is not stable :clown:
									const o = ko.getOrInsert(str, { count: 0 }).count++;
									return (
										<span key={`${str}-${o}`}>
											<PythonValueView name={str} value={v} open={open.get(str)}
												inside />
											<br />
										</span>
									);
								})}
								{data.size > limit && (
									<span key="rest" className="pl-7">
										({data.size-limit} hidden)
										<br />
									</span>
								)}
							</>
						)
						: (
							<button onClick={() => {
								open.set(true);
							}}>
								...
							</button>
						))
					: "(empty)"}
				{right}
			</span>
		);
	};

	const formatted = useContext(FormatterContext)?.(value);
	let ret: ComponentChildren;
	let isOpenable = false;
	if (formatted != null) {
		ret = formatted;
	} else if (isPythonType(value, "object")) {
		ret = (
			<span className="text-(--editor-yellow)">
				{pythonValueToString(value)}
			</span>
		);
	} else if (isPythonType(value, "module")) {
		ret = (
			<>
				<span className="text-(--editor-yellow)">
					{pythonValueToString(value)}
					{" "}
				</span>
				{renderContainer("{", "}", value.globals)}
			</>
		);
		isOpenable = value.globals.size > 0;
	} else if (isPythonType(value, "function")) {
		ret = (
			<span className="text-(--editor-yellow)">
				{pythonValueToString(value)}
			</span>
		);
	} else if (isPythonType(value, "error")) {
		ret = (
			<span className="text-(--editor-error)">
				{pythonValueToString(value)}
			</span>
		);
	} else if (isPythonType(value, "dict")) {
		ret = renderContainer("{", "}", value.map);
		isOpenable = value.map.size > 0;
	} else if (Array.isArray(value)) {
		ret = renderContainer("[", "]", new Map(value.entries()));
		isOpenable = value.length > 0;
	} else {
		ret = (
			<span
				className={clsx(
					typeof value == "string" && "text-(--editor-accent)",
					typeof value == "number" && "text-(--editor-magenta)",
					(typeof value == "boolean" || value === null)
						&& "text-(--editor-cyan)",
					value === undefined && "text-(--editor-muted)",
				)}>
				{pythonValueToString(value)}
			</span>
		);
	}

	const after = (
		<span className="inline-block align-top text-(--editor-foreground)">
			{name != null && (
				<>
					<span className="text-(--editor-yellow)">{name}</span>
					<span className="text-(--editor-bright)">{" = "}</span>
				</>
			)}
			{ret}
		</span>
	);

	return (
		<span className="python-value">
			{inside && (
				<span className={clsx("inline-block", isOpenable ? "w-2" : "w-7")} />
			)}
			{isOpenable && (
				<button
					className="inline-flex size-5 items-center justify-center pt-1 pr-0.5 align-top text-(--editor-muted)"
					onClick={() => {
						open.set(!open.open);
					}}>
					{open.open ? <ChevronUp /> : <ChevronDown />}
				</button>
			)}
			{after}
		</span>
	);
}

export function PythonWithOpen({ value }: { value: PythonValue }) {
	const open = useOpenState();
	return <PythonValueView value={value} open={open} />;
}

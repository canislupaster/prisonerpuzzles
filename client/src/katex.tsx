import { assertNotNull } from "@/shared/util";
import clsx from "clsx";
import { render } from "katex";
import "katex/dist/katex.min.css";
import { useEffect, useRef } from "preact/hooks";

export default function Katex(
	{ children, display = false, className }: {
		children: string;
		display?: boolean;
		className?: string;
	},
) {
	const ref = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		render(children, assertNotNull(ref.current, "katex ref is null"), {
			displayMode: display,
			throwOnError: false,
		});
	}, [children, display]);
	return (
		<span
			class={clsx(
				display && "block overflow-x-auto py-2",
				"[&_.katex]:text-[1.1em]!",
				className,
			)}
			ref={ref} />
	);
}

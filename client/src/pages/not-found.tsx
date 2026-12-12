import emptyImage from "@/client/src/empty.png";
import { Button, Container, DISPLAY_TITLE_CLASS } from "@/client/src/ui";
import clsx from "clsx";

export function NotFoundPage() {
	return (
		<Container width="wide">
			<h1 class={clsx(DISPLAY_TITLE_CLASS, "mt-4 text-center")}>404</h1>
			<img src={emptyImage} alt="404 not found."
				className="mx-auto my-6 h-[calc(min(60dvh,200px))] max-w-[70%]" />
			<div class="mx-auto mt-2 flex flex-row flex-wrap place-content-center gap-x-6 gap-y-2">
				<Button href="/">All puzzles</Button>
			</div>
		</Container>
	);
}

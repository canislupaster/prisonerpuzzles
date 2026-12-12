import heroLogoImage from "@/client/src/hero-logo.webp";
import { ShaderRect } from "@/client/src/shader";
import {
	Button,
	Container,
	HeartThomas,
	NEW_TAB,
	UNDERLINED_LINK,
} from "@/client/src/ui";
import { CREATOR_LINK, PUZZLES } from "@/shared/constants";
import githubImage from "./github.svg";

export function HomePage() {
	return (
		<>
			<section className="relative z-10 h-[30vh] max-h-dvh min-h-80 border-b border-b-subtle px-5 text-center">
				<ShaderRect time
					className="absolute inset-0 -z-10 flex size-full flex-col items-center justify-center pt-2">
					<span className="sr-only">PRISONER PUZZLES</span>
					<img src={heroLogoImage} className="max-h-50 animate-scale-in"
						alt="Prisoner puzzles" inert />
					<p className="mt-1 max-w-sm text-shadow-xs">
						A humble collection of prisoner dilemmas, riddles, algorithms, and
						more.
					</p>
					<a href="https://github.com/canislupaster/prisonerpuzzles"
						className="mt-2 flex gap-1.5 py-1 opacity-70 transition-opacity hover:opacity-100">
						<img src={githubImage} alt="GitHub"
							className="size-4.5 translate-y-0.5 opacity-80" />
						GitHub
					</a>
					<div aria-hidden="true"
						className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(100deg,transparent_0%,rgba(0,0,0,0.6)_20%,rgba(0,0,0,0.85)_50%,rgba(0,0,0,0.6)_80%,transparent_100%)]" />
				</ShaderRect>
			</section>
			<Container width="narrow" padTop={false}>
				<div className="grid gap-4 lg:grid-cols-2">
					{PUZZLES.map(puzzle => (
						<Button href={puzzle.path} key={puzzle.path} wide>
							<h2 className="mb-1 font-display uppercase">{puzzle.title}</h2>
							<p>{puzzle.description}</p>
						</Button>
					))}
					<p className="col-span-full">
						Sorry if you were expecting more! It took me long enough to make
						just one post. ☠️
					</p>
					<p className="col-span-full">
						I’ll crosspost to{" "}
						<a href={CREATOR_LINK} {...NEW_TAB} className={UNDERLINED_LINK}>
							my site
						</a>{" "}
						if you want to subscribe to the feed there (I would be honored).
					</p>
					<p className="col-span-full">
						<HeartThomas />
					</p>
				</div>
			</Container>
		</>
	);
}

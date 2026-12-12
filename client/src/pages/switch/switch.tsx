import { useAction } from "@/client/src/action";
import {
	CLIENT_STATE,
	createRoom,
	joinRoom,
	useRoomController,
	useRoomUpdater,
} from "@/client/src/api";
import { EDITOR_EXPAND_CONTAINER, POINTER_CLASS } from "@/client/src/constants";
import { EditorInstance, SolutionInstance } from "@/client/src/editor-instance";
import { EditorContext } from "@/client/src/editor-provider";
import { useFlag } from "@/client/src/flags";
import { Leaderboard } from "@/client/src/leaderboard";
import multiplayerIcon from "@/client/src/multiplayer.png";
import { PresentCloser } from "@/client/src/present-opener";
import { PuzzleOutline } from "@/client/src/puzzle-outline";
import { ReactShader, ShaderRectProvider } from "@/client/src/shader";
import {
	BackButton,
	BULLETED_LIST_CLASS,
	Button,
	Card,
	CARD_TITLE_CLASS,
	Collapse,
	Container,
	DashedSep,
	DISPLAY_TITLE_CLASS,
	ErrorAlert,
	FlagSpoiler,
	Heading,
	HeartThomas,
	Hints,
	Input,
	Katex,
	LABEL_CLASS,
	LoadingAnimation,
	Modal,
	NEW_TAB,
	NoteMarker,
	ReferenceLink,
	SMALL_TITLE_CLASS,
	SpoilButton,
	Spoiler,
	SwapAnimation,
	UNDERLINED_LINK,
} from "@/client/src/ui";
import { ROOM_NAME_PATTERN, ROOM_STATE } from "@/shared/api";
import type { PuzzlePath } from "@/shared/constants";
import {
	isPythonType,
	LARGE_PRISONER_COUNTS,
	type SingleStats,
} from "@/shared/puzzle-types";
import clsx from "clsx";
import {
	ClipboardCopyIcon,
	ClipboardPasteIcon,
	CopyIcon,
	PlusIcon,
} from "lucide-preact";
import { lazy } from "preact-iso";
import { useCallback, useContext, useRef, useState } from "preact/hooks";
import { Fragment } from "preact/jsx-runtime";
import z from "zod";
import { useStore } from "zustand/react";
import { useShallow } from "zustand/shallow";
import brainmadeImage from "./brainmade.svg";
import bulbImage from "./bulb.png";
import coffeeImage from "./coffee.png";
import coffee2Image from "./coffee2.png";
import dot1Image from "./dot-1.png";
import dot2Image from "./dot-2.png";
import dotEmptyImage from "./dot-empty.png";
import roomImage from "./room.png";
import rotImage from "./rot.png";

const SimpleSwitchState = lazy(async () =>
	(await import("./simple-state")).SimpleSwitchState
);
const StateGraph = lazy(async () => (await import("./state-graph")).StateGraph);
const Simulation = lazy(async () => (await import("./simulation")).Simulation);

const EditorStats = lazy(async () =>
	(await import("@/client/src/editor-stats")).EditorStats
);

const REFERENCES = {
	paper: {
		title: "One hundred prisoners and a lightbulb — logic and computation",
		description:
			"Hans van Ditmarsch, Jan van Eijck, and William Wu. KR 2010, pages 90–100.",
		href: "https://dbc.library.uu.nl/handle/1874/196767",
	},
	book: {
		title: "Mathematical Puzzles: A Connoisseur’s Collection",
		description:
			"Peter Winkler. A K Peters/CRC Press, 2004. ISBN 978-1-56881-201-4.",
		href:
			"https://www.routledge.com/Mathematical-Puzzles-A-Connoisseurs-Collection/Winkler/p/book/9781568812014",
	},
} as const;

const SECTIONS = [
	{ id: "prelude", name: "Prelude", component: Prelude },
	{ id: "flavor-text", name: "Flavor text", component: EpicTale },
	{ id: "tldr-version", name: "TL;DR", component: TldrVersion },
	{ id: "now-try-this", name: "Now try this", component: NowTryThis },
	{ id: "uniformity", name: "Uniformity", component: Uniformity },
	{ id: "optimization", name: "Optimization", component: Optimization },
	{
		id: "an-impossible-challenge",
		name: "An impossible challenge",
		component: ImpossibleChallenge,
	},
	{ id: "parting-words", name: "Parting words", component: Conclusion },
	{ id: "references", name: "References", component: References },
] as const;

function Member({ id }: { id: number }) {
	const member = useStore(
		CLIENT_STATE,
		x => x.active()?.state.memberInfo.get(id),
	);
	return member && (
		<li className="flex items-center gap-2 p-1.5"
			style={{ backgroundColor: member.color }} key={id}>
			<span className="flex aspect-square items-center justify-center text-2xl">
				{member.emoji}
			</span>{" "}
			{member.name}
		</li>
	);
}

export function Members() {
	const memberUpdater = useRoomUpdater();
	const member = useStore(CLIENT_STATE, x => x.member());
	const otherMemberIds = useStore(
		CLIENT_STATE,
		useShallow(x => {
			const room = x.active();
			return room
				? [...room.state.memberInfo.keys()].filter(x => x != room.clientId)
					.sort((a, b) => a-b)
				: [];
		}),
	);
	return (
		<Card className="grow">
			<h4 className={CARD_TITLE_CLASS}>Denizens</h4>
			<form className="mt-2">
				<h4 className={LABEL_CLASS}>
					You
					{memberUpdater.value == true && (
						<span key={member?.name}
							className="animate-fade-out font-body text-mid lowercase">
							{" "}(updated)
						</span>
					)}
				</h4>
				<div className="mt-1 flex min-h-10 items-center gap-2">
					<span
						className="flex aspect-square size-10 items-center justify-center text-2xl"
						aria-hidden="true"
						style={{ backgroundColor: member?.color }}>
						{member?.emoji}
					</span>
					<Input defaultValue={member?.name} maxLength={20} required
						pattern={ROOM_NAME_PATTERN.source} disabled={member == null}
						onInput={ev => {
							if (member != null && ev.currentTarget.checkValidity()) {
								const name = ev.currentTarget.value;
								memberUpdater.start(r => ({
									type: "setMember",
									id: r.clientId,
									member: { ...member, name },
								}));
							}
						}} />
				</div>
			</form>
			<h4 className={clsx(LABEL_CLASS, "mt-2 mb-1")}>Others</h4>
			<ul>{otherMemberIds.map(id => <Member id={id} key={id} />)}</ul>
		</Card>
	);
}

export function JoinRoom({ puzzle }: { puzzle: PuzzlePath }) {
	const roomCode = useStore(CLIENT_STATE, x => x.room?.code);
	const isActive = useStore(CLIENT_STATE, x => x.room?.type == "active");
	const [newRoomOpen, setNewRoomOpen] = useState(false);
	const [importOpen, setImportOpen] = useState(false);
	const [copiedOpen, setCopiedOpen] = useState(false);
	const newRoom = useAction(async () => {
		await createRoom(puzzle, "clear");
	});
	const join = useAction(async (code: string, abort: AbortSignal) => {
		return await joinRoom(puzzle, code, abort);
	});
	const importRoom = useAction(async (json: string) => {
		const state = ROOM_STATE.decode(
			JSON.parse(json) as z.input<typeof ROOM_STATE>,
		);
		await createRoom(puzzle, state);
		setImportOpen(false);
	});
	return (
		<Card className="grow md:max-w-lg">
			<h4 className={clsx(CARD_TITLE_CLASS, "pb-1")}>
				<img src={multiplayerIcon} alt="Multiplayer"
					className="mr-1 inline size-6 -translate-y-0.5" />{" "}
				Multiplayer mode
			</h4>
			<p className="my-2">
				<strong>This is best experienced with good company.</strong>{" "}
				Share a room with puzzle-minded friends.
			</p>
			<label className={LABEL_CLASS} htmlFor="code">Your room code</label>
			<div className="flex gap-2">
				<Input readonly value={roomCode} onFocus={ev => {
					ev.currentTarget.select();
				}} />
				<Button icon={CopyIcon} onClick={() => {
					if (roomCode != null) void navigator.clipboard.writeText(roomCode);
				}} disabled={roomCode == null} />
			</div>
			{join.loading
				? <LoadingAnimation scale={3} className="mx-auto mt-4 size-10" />
				: (
					<form className="mt-2" onSubmit={ev => {
						ev.preventDefault();
						if (ev.currentTarget.reportValidity()) {
							const code = new FormData(ev.currentTarget).get("code");
							join.start(code as string);
						}
					}}>
						<h4 className={clsx(SMALL_TITLE_CLASS, "-mb-1")}>Join a room</h4>
						<label className={LABEL_CLASS} htmlFor="code">Join code</label>
						<div className="flex gap-2">
							<Input name="code" required />
							<Button type="submit">Join</Button>
						</div>
						<ErrorAlert title="Joining room" {...join} />
						{join.value == "not_found" && (
							<p className="text-error">Room not found!</p>
						)}
					</form>
				)}
			<Collapse open={!importOpen}>
				<div className="flex items-center gap-3 text-sm">
					<Button className="mt-4" icon={PlusIcon} onClick={() => {
						setNewRoomOpen(true);
					}}>
						New room
					</Button>
					<Button className="mt-4" icon={ClipboardCopyIcon}
						iconClassName="-translate-y-[1px]" disabled={!isActive}
						onClick={() => {
							const room = CLIENT_STATE.getState().active();
							if (!room) return;
							void navigator.clipboard.writeText(
								JSON.stringify(ROOM_STATE.encode(room.state)),
							).then(() => {
								setCopiedOpen(true);
							});
						}}>
						Export
					</Button>
					<Button className="mt-4" icon={ClipboardPasteIcon} onClick={() => {
						importRoom.reset();
						setImportOpen(true);
					}}>
						Import
					</Button>
				</div>
			</Collapse>
			<Collapse open={importOpen}>
				<form className="pt-4" onSubmit={ev => {
					ev.preventDefault();
					if (ev.currentTarget.reportValidity()) {
						const json = new FormData(ev.currentTarget).get("room");
						if (json == null || json == "") setImportOpen(false);
						else importRoom.start(json as string);
					}
				}}>
					<h4 className={CARD_TITLE_CLASS}>Import room</h4>
					<label className={LABEL_CLASS} htmlFor="room">Room JSON</label>
					<div className="flex gap-2">
						<Input id="room" name="room" />
						<Button type="submit" icon={ClipboardPasteIcon}
							disabled={importRoom.loading}>
							Import
						</Button>
					</div>
					<ErrorAlert title="Importing room" {...importRoom} />
				</form>
			</Collapse>
			<Modal open={copiedOpen} title="Copied" onClose={() => {
				setCopiedOpen(false);
			}}>
				Your export was copied to clipboard.
			</Modal>
			<Modal open={newRoomOpen} title="Are you sure?" onClose={() => {
				setNewRoomOpen(false);
			}}>
				<form onSubmit={ev => {
					ev.preventDefault();
					newRoom.start();
					setNewRoomOpen(false);
				}}>
					<p>This will clear your progress and start a new room.</p>
					<div className="mt-4 flex gap-2">
						<Button type="submit" bright>New room</Button>
						<Button onClick={() => {
							setNewRoomOpen(false);
						}}>
							Cancel
						</Button>
					</div>
				</form>
			</Modal>
		</Card>
	);
}

export function SwitchPuzzle() {
	const ref = useRef<HTMLDivElement>(null);

	const { controlState, joinResult } = useRoomController("switch");
	const room = useStore(CLIENT_STATE, x => x.room);

	return (
		<>
			<div
				className={`sticky top-0 z-50 mx-4 *:aria-expanded:animate-slide-in md:mx-auto md:w-lg [&:has(*[aria-expanded=true])]:pt-2`}>
				<ShaderRectProvider>
					{useContext(EditorContext)?.errors}
					<ErrorAlert title="Joining room" {...joinResult} />
					<ErrorAlert title="Syncing room state" error={controlState.error}
						reset={() => {
							controlState.reset();
							controlState.start();
						}} />
					<ReactShader fullscreen={false} className="absolute inset-0 -z-5"
						aria-expanded={false} />
				</ShaderRectProvider>
			</div>
			<Container width="wide" padTop={false}>
				<BackButton href="/">All puzzles</BackButton>
				<h1 className={DISPLAY_TITLE_CLASS}>
					A <span className="text-accent">1-bit</span> communication puzzle
				</h1>
				<div
					className={clsx(
						"flex w-full items-start",
						POINTER_CLASS,
						EDITOR_EXPAND_CONTAINER,
					)}>
					<div className="flex-[0.1]" />
					<div
						className={clsx(
							"mx-auto flex max-w-[calc(min(var(--container-2xl),100%))] flex-col *:animate-fade-in *:[--index:sibling-index()] **:[animation-delay:calc(log(10*var(--index)+sibling-index())*100ms+50ms)] [&>p]:mt-2",
							POINTER_CLASS,
						)}
						ref={ref}>
						<div className="mt-2 flex flex-col items-stretch justify-center gap-2 pt-4 md:flex-row">
							{joinResult.loading
								? (
									<div className="mt-2 flex flex-col items-center">
										<LoadingAnimation className="size-10" />
										<p>Attempting to join room…</p>
									</div>
								)
								: <JoinRoom puzzle="switch" />}
							{room?.type == "active" && room.state.memberInfo.size > 1 && (
								<>
									<div className="hidden md:block">
										<Collapse horizontal className="h-full">
											<Members />
										</Collapse>
									</div>
									<div className="md:hidden">
										<Members />
									</div>
								</>
							)}
						</div>
						{SECTIONS.map(({ component: Component, name, id }) => {
							return (
								<Fragment key={id}>
									<div className="mt-8" />
									<Heading id={id}>{name}</Heading>
									<Component />
								</Fragment>
							);
						})}
					</div>
					<div className="block flex-[0.3] lg:hidden" />
					<PuzzleOutline sections={SECTIONS} />
				</div>
			</Container>
		</>
	);
}

function Prelude() {
	return (
		<>
			<p>
				This is a classic puzzle, but I bet it will find fresh ears here. This
				is also an experiment in creating a problem-solving environment with
				higher-than-average production value.
			</p>
			<p>
				<NoteMarker>AI use:</NoteMarker>
				I used AI for proofreading and to speed up webdev. The core content
				(including like 80% of the total code) remains handcrafted, and the rest
				is carefully reviewed/tuned by hand{"  "}
				<span className="text-mid">excluding tests</span>. It’s
				<a href="https://brainmade.org">
					<img src={brainmadeImage} alt="Brainmade"
						className="ml-2 inline h-5 opacity-90 transition-opacity hover:opacity-100"
						{...NEW_TAB} />
				</a>.
			</p>
			<img src={bulbImage} alt="A lightbulb next to 0/1 binary digits"
				className="mt-5 h-30 max-w-full self-center" />
		</>
	);
}

function EpicTale() {
	const [response, setResponse] = useFlag("hello-response", z.string());
	return (
		<>
			<p>
				You wake up bleary-eyed and brain fogged just in time for lunch.
				Stumbling out the door, even though your mind is absolutely bricked, you
				know exactly what’s going to happen. Months of nights spent scrolling
				reels have unraveled your professional self. Soon, you and other low
				performers will be put to the test. You arrive for the catered lunch and
				have just finished refilling your 32oz coffee tumbler when your manager
				slides by, weakly feigning a smile.
			</p>
			<img src={coffeeImage} alt="Say hello to your manager"
				className="mx-auto my-4 h-40" />
			<p>
				“Hey, just letting you know the session started 10 minutes ago. We’ve
				been waiting for you.”
			</p>
			<Collapse open={response == null}>
				<div className="pt-2">
					<Card>
						<div className="flex justify-around gap-2">
							{[{ name: "myFault", text: "My fault" }, {
								name: "gotLost",
								text: "I got lost",
							}, { name: "iKnow", text: "I know" }].map(({ name, text }) => (
								<button key={name} className={UNDERLINED_LINK}
									aria-pressed={response == name} onClick={() => {
									setResponse(name);
								}}>
									{text}
								</button>
							))}
						</div>
					</Card>
				</div>
			</Collapse>
			<Spoiler show={response != null}>
				<Collapse open={response != null} className="[&_p]:mt-2">
					<div className="py-3">
						<DashedSep />
					</div>
					{response != null && {
						myFault: (
							<>
								<p>
									“Wow, I’m so sorry. That’s my fault and it won’t happen
									again.”
								</p>
								<p>
									You both know it’s too late for reparations. Whether you
									wanted it to be or not, your pathetic apology is drenched in
									sarcasm. It means <b>nothing.</b>
								</p>
							</>
						),
						gotLost: (
							<>
								<p>
									“Oops. I was looking for the room but this place is like a
									maze.”
								</p>
								<p>He blinks. “But we have standup there every week.”</p>
								<p>
									“We do? I just follow <code>OTHER_EMPLOYEE</code>.”
								</p>
							</>
						),
						iKnow: (
							<>
								<p>“I know. I was hoping you wouldn’t notice though.”</p>
								<p>His smile fades. “Come with me.”</p>
							</>
						),
					}[response]}
				</Collapse>
				<img src={roomImage} alt="The conference room"
					className="mx-auto my-4 h-40" />
				<p>
					You follow him to the meeting room, a glass-walled prison with two
					glaringly vacant seats. Focused on their desperation, everyone is
					seated and ponderously silent, not bothering to open their laptops or
					turn on the lights. You flick them on before taking a chair, hoping
					it’s enough light to eat away at all the mold in your brain. Your
					manager clears his throat.
				</p>
				<p>
					“Good afternoon everyone. As we discussed last week, it’s time for
					your performance review.”
				</p>
				<p>A pause, then a lonely chuckle.</p>
				<p>
					“Sorry,{" "}
					<em>test</em>. You’ve obviously gone through the review, and due to
					pressure from above, we can’t keep all of you. So, in case you forgot,
					you’ll all be completing an assignment today. The faster you finish,
					the better.”
				</p>
				<p>
					You’ve had ample time to collude with the other prisoners and devise a
					plan where everyone announces they’ve finished at the same time. After
					all, they can’t fire <em>all</em>{" "}
					of you. The manager drones on about the task while your brain drifts
					back to bed, puny imagination bombarded with a firehose of dumb, fast
					content…
				</p>
				<img src={rotImage} alt="Brainrot" className="mx-auto my-4 h-30" />
				<p>“…and zero communication allowed.”</p>
				<img src={coffee2Image} alt="You are ejected back into reality"
					className="mx-auto my-4 h-50" />
				<p>
					The silence sharply cuts off your dopamine supply. Despite his
					hovering presence, an employer can only do so much to ensure a
					controlled testing environment. For instance, by flushing or not in
					the bathroom, you can set one bit of information shared between you
					and your fellow inmates. Your manager still has control over the order
					you enter the bathroom, but can’t exclude any one of you forever!
				</p>
				<p>
					Together, you’ve found a strategy that allows one of you to determine,
					at some point, that everyone else has completed the project.
				</p>
			</Spoiler>
		</>
	);
}

const UNIFORM_VERSION_STUBS = [
	"n: int # The total # of prisoners.",
	"state: bool # The current state of the switch.",
] as const;

const SIMPLE_VERSION_STUBS = [
	...UNIFORM_VERSION_STUBS,
	"id: int # The number of this prisoner, from 0 to n-1.",
] as const;

const TRISTATE_SWITCH_VERSION_STUBS = [
	"from typing import Literal",
	"",
	UNIFORM_VERSION_STUBS[0],
	"state: Literal[0, 1, 2] # The current state of the switch.",
] as const;

function simpleVersionCode(
	{ extraComment, flip = false }: { extraComment?: string; flip?: boolean },
) {
	return [
		"",
		"def enter() -> bool:",
		`  """Returns True if all prisoners have visited, and False otherwise.${
			extraComment != null ? "" : `"""`
		}`,
		...extraComment != null ? ["  ", `  ${extraComment}`, `  """`] : [],
		...flip ? ["  state = not state # Flip the switch."] : [],
		"  ...",
		"",
	];
}

const HARD_VERSION_STUBS = `from typing import Self

class Prisoner:
  """This represents the state of a prisoner."""

  def next(self, state: bool) -> tuple[Self, bool] | None:
    """Get the prisoner after observing the switch, and the new switch state.
    
    If None, that means this prisoner has signalled everyone has visited the
    room.
    """
    ...

  def __eq__(self, other: Self) -> bool:
    """Returns if this prisoner would behave the same as another."""
    ...

  def __ne__(self, other: Self) -> bool:
    """Returns if this prisoner may behave differently from another."""
    ...

prisoner: Prisoner # The initial prisoner state.
n: int # The number of prisoners (n >= 4).`.split("\n");

function TldrVersion() {
	return (
		<>
			<p>
				In case my word soup made you vomit, here’s the unflavored plaintext:
			</p>
			<blockquote class="my-4 space-y-2 border-l-2 border-accent pb-1 pl-5">
				<p>
					<Katex>n</Katex>{" "}
					prisoners are isolated in separate rooms. They are called to a common
					room with a switch whose state can be observed and flipped by the
					prisoner in the room. <b>The switch starts off.</b>
				</p>
				<p>
					The warden can choose some (possibly adversarial) order for them to
					enter the room, under the constraint that each prisoner must appear
					infinitely many times in this sequence. That is, there does not exist
					a time after which they never enter the room again.
				</p>
				<p>
					<i>
						How can at least one prisoner know that all others have visited the
						room?
					</i>
				</p>
				<p>
					They don't have to know immediately, but some prisoner must correctly
					claim everyone else has visited at some point.
				</p>
			</blockquote>
			<p>
				Think you’ve got it? Show me. Don’t be ashamed to use hints! It’s far
				better that you enjoy the process than get stuck, ne’er to return.
			</p>
			<p>
				<NoteMarker>Your turn:</NoteMarker>
				Write some Python to solve the puzzle in the editor below. A separate
				instance of this Python module runs{" "}
				<i>for each prisoner</i>, so you can't secretly share information. You
				can skip these, but imagine my disappointment.
			</p>

			<Hints hintId="first-hint-set" revealScheduleMinutes={[10, 10, 10]}
				className="my-4">
				<p>The prisoners can meet beforehand. How can this help?</p>
				<p>
					If the prisoners know who they are, how can the switch be used to
					signal to one another?
				</p>
				<p>If one prisoner is the “leader,” how can they count the others?</p>
			</Hints>

			<EditorInstance name="Your turn" id="first-strategy"
				renderState={props => <SimpleSwitchState {...props} />}
				renderResult={({ result, oldResult }) => (
					<EditorStats stats={result} oldStats={oldResult}
						renderKey={n => `n=${n}`} name="Number of steps vs prisoners" />
				)} puzzle="switch-starts-off" defaultSeed={69}
				initialContent={simpleVersionCode({
					extraComment:
						"This will run again every time the prisoner enters the room.",
					flip: true,
				})} stubs={SIMPLE_VERSION_STUBS} />
			<SpoilButton hintId="first-hint-set" editorId="first-strategy"
				className="mt-2">
				<h2 className={clsx(CARD_TITLE_CLASS, "pt-2")}>Solution</h2>
				<p>
					Have the first prisoner store a counter of the number of prisoners who
					have visited the room (starting at 1, when they visit). This “leader”
					will increment their counter whenever the switch is on, and turn the
					switch off.
				</p>
				<p>
					Whenever a non-first prisoner visits: the first time they enter the
					room and the switch is off, they flick the switch on, and otherwise do
					nothing. Since each prisoner is visited eventually, the next prisoner
					who hasn’t turned on the switch will get a shot at signaling to the
					leader. Hence, progress is guaranteed!
				</p>
				<SolutionInstance stubs={SIMPLE_VERSION_STUBS}
					initialContent={[
						"",
						"visited = False",
						"count = 1",
						"",
						"def enter() -> bool:",
						"  if state and id == 0:",
						"    state = False",
						"    count += 1",
						"  elif not state and id != 0 and not visited:",
						"    visited = True",
						"    state = True",
						"  return count >= n",
						"",
					]} id="first-strategy-solution" name="Code" className="mt-4" />
			</SpoilButton>
		</>
	);
}

function NowTryThis() {
	return (
		<>
			<p>
				It seems you all are the second session of the day, and the previous
				examinees have converged on the same idea. But nobody has any idea what
				state they left the bit of information in! Can you make it work anyways?
			</p>

			<Hints hintId="random-start-hints" prevProblem="first-strategy"
				revealScheduleMinutes={[5, 10]} className="mt-4">
				<p>How much can the answer be off by, using your previous strategy?</p>
				<p>What happens when you run your strategy again?</p>
			</Hints>

			<EditorInstance name="Now try this" id="random-start" className="mt-4"
				renderState={props => <SimpleSwitchState {...props} />}
				renderResult={({ result, oldResult }) => (
					<EditorStats stats={result} oldStats={oldResult}
						renderKey={n => `n=${n}`} name="Number of steps vs prisoners" />
				)} puzzle="switch-starts-random" defaultSeed={42}
				initialContent={simpleVersionCode({
					extraComment: "N.B. the switch can start on or off!",
				})} stubs={SIMPLE_VERSION_STUBS} />

			<SpoilButton hintId="random-start-hints" editorId="random-start"
				className="mt-2">
				<h2 className={clsx(CARD_TITLE_CLASS, "pt-2")}>Solution</h2>
				<p>
					Just do the original solution twice. While the switch being initially
					on can add at most 1 to the first count, all prisoners must be visited
					for the total count to hit <Katex>2n</Katex>.
				</p>
				<SolutionInstance stubs={SIMPLE_VERSION_STUBS}
					initialContent={[
						"",
						"visited = 2",
						"count = 2",
						"",
						"def enter() -> bool:",
						"  if state and id == 0:",
						"    state = False",
						"    count += 1",
						"  elif not state and id != 0 and visited != 0:",
						"    visited -= 1",
						"    state = True",
						"  return count >= 2*n",
						"",
					]} id="random-start-solution" name="Code" className="mt-4" />
			</SpoilButton>
		</>
	);
}

function Uniformity() {
	return (
		<FlagSpoiler flag="show-uniformity" prevProblem="first-strategy"
			className="pt-2">
			<p>
				What if we required that all prisoners behave the same? That is, if they
				have observed the same sequence of lightbulb states when they entered
				the room, they behave the same way: they should change the switch's
				state and decide if everyone else has visited identically.
			</p>
			<p>
				For <Katex>n=2</Katex>{" "}
				it takes just a moment to see that the simplest solution still works.
				For <Katex>n=3</Katex>, it’s still possible:
			</p>

			<Hints hintId="uniformity-small-hints" prevProblem="first-strategy"
				revealScheduleMinutes={[10, 10]} className="mt-4">
				<p>How can you single out a prisoner?</p>
				<p>
					How can you ensure the second distinct prisoner to visit the room
					knows this fact?
				</p>
			</Hints>

			<EditorInstance name="Up the ante" id="uniformity-small" className="mt-4"
				renderState={props => <SimpleSwitchState {...props} />}
				renderResult={({ result, oldResult }) => (
					<EditorStats stats={result} oldStats={oldResult} renderKey={n =>
						`n=${n}`} name="Number of steps vs prisoners" />
				)} puzzle="switch-uniform-small" defaultSeed={420}
				initialContent={simpleVersionCode({
					extraComment: "n=3 and the switch always starts off, as advertised.",
				})} stubs={UNIFORM_VERSION_STUBS} />

			<SpoilButton hintId="uniformity-small-hints" editorId="uniformity-small"
				className="mt-2">
				<h2 className={clsx(CARD_TITLE_CLASS, "pt-2")}>Solution</h2>
				<p>
					The second distinct prisoner to enter the room is always the leader,
					and knows this since the switch is on the first time they enter.
					Everyone else turns the switch on once. I think you can verify the
					cases work out.
				</p>
				<SolutionInstance stubs={UNIFORM_VERSION_STUBS}
					initialContent={[
						"",
						"visited = False",
						"count = 1",
						"leader = False",

						"def enter() -> bool:",
						"  if state and (not visited or leader):",
						"    leader = True",
						"    state = False",
						"    count += 1",
						"  elif not visited:",
						"    state = True",
						"  visited = True",
						"  return count >= n",
						"",
					]} id="uniformity-small-solution" name="Code" className="mt-4" />
			</SpoilButton>

			<p className="mt-4">
				And it’s always possible (for any <Katex>n</Katex>!) if the switch is
				{" "}
				<b>tri-state</b>, and starts in the first state:
			</p>
			<Hints hintId="uniformity-tri-switch-hints" prevProblem="uniformity-small"
				revealScheduleMinutes={[5, 10]} className="mt-4">
				<p>How can you elect a leader?</p>
				<p>
					How can the other prisoners know they are not the leader, if the
					leader is the first prisoner to enter the room?
				</p>
			</Hints>
			<EditorInstance name="Triple it" id="uniformity-tri-switch"
				className="mt-4" renderState={props => <SimpleSwitchState {...props} />}
				renderResult={({ result, oldResult }) => (
					<EditorStats stats={result} oldStats={oldResult}
						renderKey={n => `n=${n}`} name="Number of steps vs prisoners" />
				)} puzzle="switch-uniform-tristate" defaultSeed={123}
				initialContent={simpleVersionCode({
					extraComment: "The switch starts at 0.",
				})} stubs={TRISTATE_SWITCH_VERSION_STUBS} />

			<SpoilButton hintId="uniformity-tri-switch-hints"
				editorId="uniformity-tri-switch" className="mt-2">
				<h2 className={clsx(CARD_TITLE_CLASS, "pt-2")}>Solution</h2>
				<p>
					Simple: the first person to enter flips the first switch from 0 to 1,
					marking themselves as the leader. The rest proceeds identically to the
					first puzzle, except off/on map to states 1/2.
				</p>
				<SolutionInstance stubs={TRISTATE_SWITCH_VERSION_STUBS}
					initialContent={[
						"",
						"visited = False",
						"count = 1",
						"leader = False",
						"",
						"def enter() -> bool:",
						"  if state==0:",
						"    leader = True",
						"    state = 1",
						"  elif not visited and state==1 and not leader:",
						"    state = 2",
						"    visited = True",
						"  elif state==2 and leader:",
						"    count += 1",
						"    state = 1",
						"    ",
						"  return count >= n",
						"",
					]} id="uniformity-tri-switch-solution" name="Code" className="mt-4" />
			</SpoilButton>
		</FlagSpoiler>
	);
}

function ImpossibleChallenge() {
	const [selectedId, setSelectedId] = useFlag(
		"impossible-selected-id",
		z.number(),
	);
	return (
		<FlagSpoiler flag="show-impossible-challenge"
			prevProblem="uniformity-tri-switch" className="pt-2">
			<p className="mt-4">
				When a friend told me of the original (simple) problem, I tried to
				clarify that prisoners didn’t know who they were. But my friend thought
				I was asking about whether a prisoner knew if they were the{" "}
				<Katex>i</Katex>th to be called and I left very confused, thinking the
				prisoners could not distinguish themselves: the uniform variant we
				already discussed. After many hours of thought I asked gippity, who
				immediately pointed me to a{" "}
				<a class={UNDERLINED_LINK}
					href="https://math.stackexchange.com/a/3175037">
					Stack Exchange post (spoilers!)
				</a>
				, which in turn cited{" "}
				<ReferenceLink {...REFERENCES.book}>[2]</ReferenceLink>, one of Peter
				Winkler’s puzzle books.
			</p>
			<p>
				Winkler sketched a proof that the uniform version (with each prisoner
				behaving identically) is impossible for{" "}
				<Katex>{"n\\geq4"}</Katex>. To make it feasible to write an adversary,
				I’ll lend you a few methods that expose the prisoners’ strategy and
				we’ll keep the state space small (like, at most a few thousand prisoner
				states).
			</p>
			<p>
				Your goal is to get a prisoner to incorrectly state that everyone else
				has visited the room, assuming their strategy requires that one of them
				will eventually say everyone has visited the room if each prisoner is
				visited infinitely many times.
			</p>
			<p>
				Fair warning, this interesting result is <i>very annoying</i>{" "}
				to derive and I strongly suggest you use the hints, unless you're{" "}
				<a href="https://www.linkedin.com/in/wilbert-chu-15609433b/"
					className={UNDERLINED_LINK} {...NEW_TAB}>
					Wilbert
				</a>.
			</p>
			<p>
				<NoteMarker>Note:</NoteMarker>
				That last assumption is important! A general strategy does not exist.
			</p>

			<Hints hintId="impossible-hint-set"
				revealScheduleMinutes={[10, 20, 20, 45, 45, 20]} className="mt-4">
				<p>
					If you’re wondering how to make sense of the shared strategy, try
					thinking of it as a state machine (more precisely, a DFA /
					deterministic finite automaton). This graph has directed edges
					depending on the observed state of the switch, and a state may be
					terminal if it signals.
				</p>
				<p>
					As the adversary, you can use your predictions to make a prisoner
					reenter a room until they settle on an outcome or enter a cycle.
				</p>
				<p>What are the possible inputs/outputs of this process?</p>
				<p>
					How can you simplify the behavior of each prisoner to (roughly, a bit
					more than) a single number?
				</p>
				<p>
					Remember: you are guaranteed that the prisoners will eventually signal
					that everyone has visited, as long as you don’t skip out on one
					forever. What does this imply about their strategy?
				</p>
				<p>
					If you assign a number to each prisoner depending on how many times
					they turn on or off the switch before becoming effectively idle or
					signalling, how must these numbers balance out? How many distinct
					numbers can you have?
				</p>
				<p>
					Since you can only have two distinct numbers of opposing sign, how can
					you restrict the number of prisoners to still get a signal to occur?
				</p>
			</Hints>

			<EditorInstance name="The dark side" className="mt-4" id="impossible"
				renderState={props => (
					<StateGraph setSelectedId={setSelectedId}
						selectedId={selectedId ?? null} {...props} />
				)} formatter={({ state, value }) => {
				if (isPythonType(value, "object")) {
					const prisonerState = state.findIndex(x => x.instance == value.ptr);
					if (prisonerState == -1) return undefined;

					return (
						<button onClick={() => {
							if (selectedId == prisonerState) setSelectedId(null);
							else setSelectedId(prisonerState);
						}}
							className={clsx(
								UNDERLINED_LINK,
								selectedId == prisonerState && "text-accent",
								"inline-flex items-center gap-1.5",
							)}>
							<SwapAnimation className="size-3.5">
								{selectedId == prisonerState
									? [
										<img src={dot1Image} alt="Selected" key="1" />,
										<img src={dot2Image} aria-hidden alt="" key="2" hidden />,
									]
									: <img src={dotEmptyImage} alt="Unselected" />}
							</SwapAnimation>
							State {prisonerState}
						</button>
					);
				}
			}}
				renderResult={({ result, oldResult }) => (
					<EditorStats stats={result} oldStats={oldResult}
						renderKey={n => `n=${n}`} name="Number of steps vs prisoners" />
				)} puzzle="switch-adversarial" defaultSeed={67}
				initialContent={[
					"",
					`def solve() -> list[int]:`,
					`  """Produce an adversarial sequence of visits to the room.`,
					"",
					`  The returned list shouldn’t include every prisoner, but result in one`,
					`  signalling everyone has visited the room.`,
					"",
					"  (The switch starts off again!)",
					`  """`,
					`  ...`,
					"",
				]} stubs={HARD_VERSION_STUBS} />

			<SpoilButton hintId="impossible-hint-set" editorId="impossible"
				className="mt-2">
				<h2 className={clsx(CARD_TITLE_CLASS, "pt-2")}>Solution</h2>
				<p>
					As noted, the statement that they eventually signal (that everyone
					else has visited) does all the heavy lifting.
				</p>
				<p>There are quite a few implications of this:</p>
				<ul className={BULLETED_LIST_CLASS}>
					<li>
						The adversary can represent each prisoner by{" "}
						<b>
							how many times they flip the switch on when it’s off (potentially
							unbounded) and leave it there (or off/on), and whether they signal
							at the end of this
						</b>.
					</li>
					<li>
						The only information prisoners have to decide this is the{" "}
						<b>initial switch state</b>.
					</li>
					<li>
						Unless the first kind signals immediately or does not require input
						from other prisoners to signal (i.e. always signal without waiting
						for someone else to flip the switch), there should be at least 2
						different kinds (otherwise they both flip the switch in the same
						direction).
					</li>
					<li>
						When both types must exist, the first prisoner must set the switch
						on immediately. Otherwise, just iterating through all{" "}
						<Katex>0\dots n-1</Katex>{" "}
						prisoners can force them all to have the same type.
					</li>
					<li>
						Likewise, the second kind must eventually turn the switch off or
						signal (again, unless visiting the first kind a lot eventually
						signals on its own). So it’s possible for the adversary to alternate
						the kinds across all <Katex>n</Katex> prisoners.
					</li>
					<li>
						In this setup, the{" "}
						<Katex>
							{"\\sum \\text{(number of flips}\\allowbreak\\text{ from the kind}\\allowbreak\\text{ that does not signal)}"}
						</Katex>{" "}
						must trigger the other kind to signal. So, depending on which kind
						signals, visiting the other kind often enough will trigger the
						signal without needing all <Katex>n</Katex> prisoners.
					</li>
				</ul>
				<p>
					I don’t want to trouble you with the next couple messy observations,
					since the above is enough to implement. (Sorry about handwaving here.)
					Anyways, it turns out that just cycling through the first 2 or 3
					prisoners is sufficient, if you also wait for them to settle on a
					state. Note that this works for cycles by returning each prisoner to
					the same state for each cycle, unless the switch state changes in
					between.
				</p>
				<p>
					I agree my reasoning is handwavy here, but I have thought about this
					for way too long and it's always overwhelming casework. Besides, chat
					tells me it's right, so I can probably give you a million lines of
					Lean if you're worried about correctness...
				</p>

				<SolutionInstance stubs={HARD_VERSION_STUBS}
					initialContent={[
						"from typing import Generator",
						"",
						"def check(k: int) -> Generator[list[int] | None]:",
						"  prisoners = [prisoner] * k",
						"  out = []",
						"  state = False",
						"",
						"  while True:",
						"    for i in range(k):",
						"      # yeah this is slow, too lazy to make this hashable.",
						"      x = prisoners[i], state",
						"",
						"      previous_states = []",
						"      while x not in previous_states:",
						"        out.append(i)",
						"        previous_states.append(x)",
						"        x = prisoners[i].next(state)",
						"        if x is None:",
						"          yield out",
						"          return",
						"",
						"        prisoners[i], state = x",
						"",
						"      yield None",
						"",
						"def solve() -> list[int]:",
						"  a, b = check(2), check(3)",
						"  while True:",
						"    for x in (a, b):",
						"      result = next(x)",
						"      if result is not None:",
						"        return result",
					]} id="impossible-solution" name="Code" className="mt-4" />
			</SpoilButton>
		</FlagSpoiler>
	);
}

function Optimization() {
	const curveCallback = useCallback(
		async (pts: readonly (readonly [number, SingleStats])[]) =>
			(await import("@/client/src/editor-stats")).quadFit(50, x => x, pts),
		[],
	);
	return (
		<FlagSpoiler flag="show-optimization" prevProblem="first-strategy"
			className="pt-2">
			<p>
				Back to the original question: how long are the prisoners confined for,
				assuming they are selected randomly to enter the room? If a single
				leader is elected, let <Katex>T_k</Katex>{" "}
				denote the expected number of steps until <Katex>k</Katex>{" "}
				prisoners have signalled to the leader,
			</p>
			<div class="md:hidden">
				<Katex display>
					{"\\begin{aligned} T_k &= T_{k-1} + n + \\frac{n}{n-1-(k-1)} \\\\ &= \\sum_{i=0}^{k-1} \\left(n + \\frac{n}{n-1-i}\\right) \\end{aligned}"}
				</Katex>
			</div>
			<div class="hidden md:block">
				<Katex display>
					{"T_k = T_{k-1} + n + \\frac{n}{n-1-(k-1)} = \\sum_{i=0}^{k-1} \\left(n + \\frac{n}{n-1-i}\\right)"}
				</Katex>
			</div>
			<p>Hence,</p>
			<div class="md:hidden">
				<Katex display>
					{"\\begin{aligned} T_{n-1} &= \\sum_{i=1}^{n-1} \\left(n + \\frac{n}{i}\\right) \\\\ &= n\\left(n-1 + H_{n-1}\\right) \\\\ &\\approx n \\left(n-1 + \\ln(n-1)\\right) \\end{aligned}"}
				</Katex>
			</div>
			<div class="hidden md:block">
				<Katex display>
					{"T_{n-1} = \\sum_{i=1}^{n-1} \\left(n + \\frac{n}{i}\\right) = n\\left(n-1 + H_{n-1}\\right) \\approx n \\left(n-1 + \\ln(n-1)\\right)"}
				</Katex>
			</div>
			<p>
				where <Katex>H_n</Katex> is the{" "}
				<a class={UNDERLINED_LINK}
					href="https://en.wikipedia.org/wiki/Harmonic_number">
					harmonic number
				</a>{" "}
				<Katex>{"\\sum_{i=1}^n 1/i"}</Katex>. This matches a simulation:
			</p>

			<Simulation />

			<p>
				Can we make this faster? There are a couple tricks that shave off a
				margin (for instance, letting all prisoners count, even if they can’t
				reset the bit), but none I’ve seen defy the <Katex>{"O(n^2)"}</Katex>
				{" "}
				term. This is an interesting problem in itself, but I think things get
				even more unpredictable when you re-add the uniformity constraint and
				allow randomness (each prisoner just happens to have a coin on them).
			</p>

			<Hints hintId="uniform-random-optimization-hints"
				revealScheduleMinutes={[10, 15, 10, 15]} className="mt-4">
				<p>How can you use randomness to differentiate the prisoners?</p>
				<p>
					If each prisoner stores a counter, how can you make sure that,
					eventually, all the “counts” are concentrated in a single prisoner?
				</p>
				<p>
					In the solution to the original puzzle, the leader always “accepts”
					the state of the switch, incrementing their count and turning off the
					switch. How can you vary the acceptance criteria?
				</p>
				<p>Find interesting ways to derive an acceptance probability.</p>
			</Hints>

			<EditorInstance name="Let’s gamble" className="mt-4"
				id="uniform-random-optimization"
				renderState={props => <SimpleSwitchState {...props} />}
				renderResult={({ result, oldResult }) => (
					<EditorStats stats={result} oldStats={oldResult}
						renderKey={n => `n=${n}`} name="Number of steps vs prisoners"
						fitCurve={curveCallback} />
				)} puzzle="switch-uniform-random" defaultSeed={7}
				initialContent={simpleVersionCode({
					extraComment:
						"You can use the `random` module, and the switch starts off.",
				})} stubs={UNIFORM_VERSION_STUBS} />

			<SpoilButton hintId="uniform-random-optimization-hints"
				editorId="uniform-random-optimization" className="mt-2">
				<h2 className={clsx(CARD_TITLE_CLASS, "pt-2")}>Solution</h2>
				<p>
					Instead of having a single leader, I have prisoners receive or donate
					their counts based on how much they currently have: the rich get
					richer, and the poor get poorer. Note I also fully saturate the
					probability at{" "}
					<Katex>{`\\text{count} = (n+1)/2`}</Katex>, since at that point we
					pretty much have a leader.
				</p>
				<p>
					If you’re looking for a direction to explore, I expect using that
					prisoners are visited in a random order will prove helpful. The number
					of prior visits is a proxy for how many times other prisoners have
					been visited, and therefore contains a lot of information!
				</p>
				<SolutionInstance stubs={UNIFORM_VERSION_STUBS}
					initialContent={[
						"",
						"import random",
						"",
						"cur = 1",
						"",
						"def enter() -> bool:",
						"  accept = random.random() < pow(cur / ((n+1)/2), 1.3 if n>10 else 1.8)",
						"  ",
						"  if accept and state:",
						"    cur+=1",
						"    state=False",
						"",
						"  if cur >= n:",
						"    return True",
						"    ",
						"  if not accept and not state and cur>0:",
						"    cur-=1",
						"    state=True",
						"  ",
						"  return False",
						"",
					]} id="uniform-random-optimization-solution" name="Code"
					className="mt-4" />
			</SpoilButton>

			<p>
				Once you’re done, let’s see how your solution stacks up. The score is
				just the sum of total steps across all trials (lower is better!)
			</p>

			<Leaderboard leaderboard="switch-uniform-random" className="mt-2"
				header={LARGE_PRISONER_COUNTS.map(x => `n=${x}`)} name="Solution zoo"
				editorId="uniform-random-optimization">
				{row =>
					LARGE_PRISONER_COUNTS.map(x =>
						`${row.result.get(x)?.sumSteps ?? "?"} steps`
					)}
			</Leaderboard>
		</FlagSpoiler>
	);
}

function Conclusion() {
	return (
		<>
			<p>
				If, after all this, you’re somehow still interested in this puzzle, the
				synchronized twist in{" "}
				<ReferenceLink {...REFERENCES.paper}>[1]</ReferenceLink>{" "}
				might interest you.
			</p>
			<p>
				I know this is the content I would enjoy consuming, even though it does
				require some effort! But it’s certainly more appealing than one
				paragraph in a warehouse of puzzles, as is traditional. That austere
				format feels purer, but lonely and less accessible. Even if you get more
				out of solving problems without this added “fluff,” if there’s less
				chance you would have seriously attempted the problem, a glamourized
				version has to be better, and I hope it has been.
			</p>
			<PresentCloser />
			<p>
				<HeartThomas />
			</p>
		</>
	);
}

function References() {
	return (
		<>
			<ol class="list-inside list-decimal *:mt-2">
				<li>
					<ReferenceLink {...REFERENCES.paper}>
						{REFERENCES.paper.title}
					</ReferenceLink>
					, by Hans van Ditmarsch, Jan van Eijck, and William Wu.
				</li>
				<li>
					<ReferenceLink {...REFERENCES.book}>
						<em>{REFERENCES.book.title}</em>
					</ReferenceLink>
					, by Peter Winkler.
				</li>
			</ol>
		</>
	);
}

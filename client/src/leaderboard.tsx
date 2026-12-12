import {
	type LeaderboardName,
	type LeaderboardRow,
	ROOM_NAME_PATTERN,
} from "@/shared/api";
import { PUZZLE_HANDLER_INFOS, type PuzzleTypes } from "@/shared/puzzle-types";
import clsx from "clsx";
import { ChevronLeftIcon, ChevronRightIcon, TrashIcon } from "lucide-preact";
import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useRef } from "preact/hooks";
import z from "zod";
import { useStore } from "zustand";
import { useImmediateAction } from "./action";
import { API_CLIENT, CLIENT_STATE, isLeader, useRoomUpdater } from "./api";
import { POINTER_CLASS } from "./constants";
import crownImage from "./crown.png";
import emptyImage from "./empty.png";
import { useFlagDefault } from "./flags";
import leaderboardSortedImage from "./leaderboard-sorted.png";
import leaderboardImage from "./leaderboard.png";
import pointerImage from "./pointer.png";
import royalRoadImage from "./royal-road.png";
import {
	Button,
	CARD_TITLE_CLASS,
	Collapse,
	ErrorAlert,
	Input,
	LABEL_CLASS,
	LoadingAnimation,
	SMALL_EMPHASIS_CLASS,
	SMALL_TITLE_CLASS,
	useChangedValue,
	useLastValue,
} from "./ui";

const PER_PAGE_RESULTS = 20;

export function Leaderboard<K extends LeaderboardName>(
	{ leaderboard, children, header, name, editorId, className }: {
		className?: string;
		leaderboard: LeaderboardName;
		children: (
			x: LeaderboardRow & { result: PuzzleTypes<K>["result"] },
		) => ComponentChildren[];
		header: ComponentChildren[];
		name: ComponentChildren;
		editorId: string;
	},
) {
	const [leaderboardPage, setLeaderboardPage] = useFlagDefault<
		number | "submission"
	>(
		`${leaderboard}-leaderboard-page`,
		z.number().or(z.literal("submission")),
		"submission",
	);
	const show = useStore(
		CLIENT_STATE,
		x => x.active()?.state.editors.get(editorId)?.doneAt != null,
	);
	const leaderboardSubmission = useStore(
		CLIENT_STATE,
		x => x.active()?.state.editors.get(editorId)?.leaderboardSubmission,
	);
	const data = leaderboardSubmission?.data;
	const [leaderboardName, setLeaderboardName] = useFlagDefault(
		"leaderboard-name",
		z.string(),
		"",
	);

	const lastSubmissionIdRef = useRef<number | "noRoom" | null>(null);

	// if leader, go to submission
	useEffect(() => {
		const room = CLIENT_STATE.getState().active();
		if (leaderboardSubmission?.type != "ok" || data == null) return;
		if (
			room != null && lastSubmissionIdRef.current != data.id && isLeader(room)
		) {
			setLeaderboardPage("submission");
		}
		lastSubmissionIdRef.current = data.id;
	}, [data, leaderboardSubmission, setLeaderboardPage]);

	const submissionId = leaderboardSubmission?.type == "ok" ? data?.id : null;
	const result = useImmediateAction(async () => {
		if (!show) return null;

		// so originally i had true pagination, now i dont. oh well
		const data = await API_CLIENT.call("getLeaderboard", { leaderboard });

		const idx = data.rows.findIndex(x => x.id == submissionId);
		const page = leaderboardPage == "submission"
			? (idx == -1 ? 0 : Math.floor(idx/PER_PAGE_RESULTS))
			: Math.min(
				leaderboardPage,
				Math.max(Math.ceil(data.rows.length/PER_PAGE_RESULTS)-1, 0),
			);
		const decoded = data.rows.slice(
			page*PER_PAGE_RESULTS,
			(page+1)*PER_PAGE_RESULTS,
		).map(v => ({
			...v,
			result: PUZZLE_HANDLER_INFOS[leaderboard].result.safeDecode(
				v.result as never,
			).data as PuzzleTypes<K>["result"] | undefined,
		}));

		return { ...data, rows: decoded, page };
	}, [leaderboard, leaderboardPage, show, submissionId]);

	const rowUpdater = useRoomUpdater();
	const rowName = useChangedValue(data?.name ?? "", name => {
		rowUpdater.start({
			type: "runUpdate",
			editorId,
			update: { type: "updateLeaderboardName", leaderboard, name },
		});
	});
	const changedLeaderboardName = useChangedValue(
		leaderboardName,
		setLeaderboardName,
	);

	const nameInputMessage = (x: HTMLInputElement) => {
		const valid = ROOM_NAME_PATTERN.test(x.value);
		const oldValid = x.checkValidity();
		x.setCustomValidity(valid ? "" : "Keep it alphanumeric, at most 20 chars");
		if (!valid && oldValid) {
			x.reportValidity();
		}
	};

	const submitForm = (
		<>
			<form onSubmit={ev => {
				ev.preventDefault();
				if (ev.currentTarget.reportValidity()) {
					rowUpdater.start({
						type: "runUpdate",
						editorId,
						update: {
							type: "submitToLeaderboard",
							leaderboard,
							name: changedLeaderboardName.value,
						},
					});
				}
			}} className="max-w-sm">
				<h4 className={CARD_TITLE_CLASS}>Submit solution</h4>
				<p className="mb-2 text-md/tight text-mid">
					Submit your solution to the leaderboard. It will be judged against
					system tests, so make sure your code still works!
				</p>

				<div
					className={clsx("flex items-end gap-2 self-stretch", POINTER_CLASS)}>
					<label className="grow">
						<span className={LABEL_CLASS}>Name</span>

						<Input required value={changedLeaderboardName.value} onInput={x => {
							nameInputMessage(x.currentTarget);
							changedLeaderboardName.set(x.currentTarget.value);
						}} />
					</label>

					<Button className="h-10" type="submit">Submit</Button>
				</div>
			</form>

			<ErrorAlert title="Submission error" className="mt-2 -mb-4">
				{leaderboardSubmission?.type == "error" && (
					<>
						<p>
							We couldn’t process your submission. Maybe try running it locally
							to make sure it actually works?
						</p>
						<p className={clsx("mt-2", SMALL_EMPHASIS_CLASS)}>
							<b>Error:</b> {leaderboardSubmission.error}
						</p>
					</>
				)}
			</ErrorAlert>
		</>
	);

	let rowI = 0;

	const lastPageIndicator = useLastValue(
		result.value
			? `${result.value.page*PER_PAGE_RESULTS+1}-${
				Math.min((result.value.page+1)*PER_PAGE_RESULTS, result.value.total)
			} of ${result.value.total}`
			: null,
	);

	return (
		<div
			className={clsx("group border border-subtle", POINTER_CLASS, className)}>
			<div
				className={clsx(
					"relative z-5 flex items-center gap-0.5 border-b border-b-subtle p-0",
					POINTER_CLASS,
					SMALL_TITLE_CLASS,
				)}>
				<div className="relative ml-2 *:h-6 *:transition-opacity">
					<img src={leaderboardImage} alt="Leaderboard"
						className="group-hover:opacity-0 group-hover:delay-100" />
					<img src={leaderboardSortedImage} alt="Leaderboard"
						className="absolute inset-0 opacity-0 not-group-hover:delay-100 group-hover:opacity-100" />
				</div>
				<h4 className="m-2">{name}</h4>

				<div
					className={clsx(
						"ml-auto flex items-center gap-2 p-1 px-2 pr-3 opacity-70 transition-opacity hover:opacity-100",
						LABEL_CLASS,
					)}>
					<div className="grow basis-0 text-mid">
						<Collapse horizontal open={result.loading || result.value != null}>
							{lastPageIndicator}
						</Collapse>
					</div>
					<div className="flex items-center *:px-1 **:transition-transform">
						<button onClick={() => {
							if (result.value != null) {
								setLeaderboardPage(result.value.page-1);
							}
						}}
							className="group/arrow not-disabled:hover:text-accent disabled:text-subtle"
							disabled={result.value == null || result.value.page == 0}>
							<ChevronLeftIcon className="not-group-disabled/arrow:group-hover/arrow:-translate-x-1" />
						</button>{" "}
						<button onClick={() => {
							if (result.value != null) {
								setLeaderboardPage(result.value.page+1);
							}
						}}
							className="group/arrow not-disabled:hover:text-accent disabled:text-subtle"
							disabled={result.value == null
								|| (result.value.page+1)*PER_PAGE_RESULTS
									>= result.value.total}>
							<ChevronRightIcon className="not-group-disabled/arrow:group-hover/arrow:translate-x-1" />
						</button>
					</div>
				</div>
			</div>

			<ErrorAlert title="Error loading leaderboard" error={result.error}
				padTop={false} />

			{/* resubmit */}
			<Collapse open={show && leaderboardSubmission?.type != "ok"}>
				<div className="col-span-full flex flex-col items-center gap-2 border-b border-subtle px-4 py-3 pb-6">
					{submitForm}
				</div>
			</Collapse>

			<Collapse>
				<div
					className={clsx(
						"relative grid min-h-60 overflow-x-auto",
						POINTER_CLASS,
					)}
					style={{
						gridTemplateColumns: `auto 1fr auto repeat(${header.length},auto)`,
						gridTemplateRows: result.value != null
							? `repeat(${result.value.rows.length+2},auto) 1fr`
							: "auto auto 1fr",
					}}>
					<div
						className={clsx(
							"absolute inset-0 z-15 flex flex-col items-center justify-center gap-2 bg-black/50 opacity-0 transition-opacity",
							(result.loading || leaderboardSubmission?.type == "submitting")
								&& "opacity-100",
						)}
						inert={!(result.loading
							|| leaderboardSubmission?.type == "submitting")}>
						<LoadingAnimation className="size-20" />
						<h4>{result.loading ? "Just a second…" : "Judging…"}</h4>
					</div>

					{["#", "Name", "Score", ...header].map((col, i) => (
						// eslint-disable-next-line @eslint-react/no-array-index-key
						<div key={i}
							className={clsx(
								"sticky top-0 z-11 border-x-1 border-b border-subtle/70 border-b-subtle bg-black px-2 text-mid",
								LABEL_CLASS,
							)}>
							{col}
						</div>
					))}

					{/* submit */}
					{(result.value?.rows == null || result.value.rows.length == 0)
						? (
							<div className="col-span-full flex flex-col items-center gap-2 p-4 py-6">
								{!show
									? (
										<>
											<img src={royalRoadImage}
												alt="This leaderboard is my secret medieval roleplaying club. Solve the problem for access."
												className="w-60" />
											<p className="text-center">Solve the problem first.</p>
										</>
									)
									: (
										<div className="max-w-sm">
											<img src={emptyImage} alt="There’s nothing here"
												className="mx-auto mb-2 h-20" />
											<p>
												wtf how did you get here? did you delete your
												submission, which was the only one?
											</p>
										</div>
									)}
							</div>
						)
						: result.value.rows.map((row, i) => {
							const visibleRowIndex = rowI++;
							if (row.result == null || result.value == null) return;
							const place = i+PER_PAGE_RESULTS*result.value.page;
							const winner = place == 0 && (
								<img alt="Winner" src={crownImage} className="inline size-7" />
							);

							return [
								place+1,
								<Fragment key="name">
									{row.id == data?.id
										? (
											<label className="inline-flex min-w-40 items-center gap-1 p-1 align-middle font-body">
												{winner}
												<span className="relative">
													<div key={data.name}
														className="absolute inset-0 animate-fade-out bg-accent mask-size-[100%_100%] mask-no-repeat"
														style={{ maskImage: `url(${pointerImage})` }} />
													<img alt="Your leaderboard entry" className="w-9"
														src={pointerImage} />
												</span>
												<Input fillHeight value={rowName.value} onInput={x => {
													nameInputMessage(x.currentTarget);
													rowName.set(x.currentTarget.value, {
														commit: x.currentTarget.checkValidity(),
													});
												}} onBlur={rowName.reset}
													className="grow px-1.5! py-1" />
												<Button icon={TrashIcon} className="h-7 px-1!"
													onClick={() => {
														rowUpdater.start({
															type: "runUpdate",
															editorId,
															update: {
																type: "deleteLeaderboardRow",
																leaderboard,
															},
														});
													}} />
											</label>
										)
										: (
											<>
												{winner}
												<span className="inline-block w-1" aria-hidden />
												{row.name}
											</>
										)}
								</Fragment>,
								row.score,
								...children({ ...row, result: row.result }),
							].map((col, j) => (
								<div
									className={clsx(
										"content-center border-x-1 border-b-2 border-subtle px-1 py-0.5 text-center whitespace-nowrap",
										SMALL_EMPHASIS_CLASS,
										visibleRowIndex%2 == 0 && "bg-subtle/25",
									)}
									/* eslint-disable-next-line @eslint-react/no-array-index-key */
									key={`${i}-${j}`}>
									{col}
								</div>
							));
						})}
					<div className="col-span-full" />
				</div>
			</Collapse>
			<div className="-mt-1" />
		</div>
	);
}

import { type JSX, useCallback, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { StudyItemData } from "../../agent/schemas.ts";
import { parseDrill, type TempoLadderConfig } from "../../domain/index.ts";
import { createTempoLadderState, getTempoLadderSteps, tempoLadderOptionsFromConfig } from "../../drills/index.ts";
import type { TomTranslator } from "../i18n.ts";
import { useLoaded } from "../study/useLoaded.ts";
import type { StudioActions } from "../types.ts";
import "../study/study.css";
import "./practice.css";

type Entry = StudioSnapshot["practiceLogs"][number];
type Block = Entry["blocks"][number];

const ADAPT_REF = "tom-adaptation";

function rungs(ladder: TempoLadderConfig): number[] {
	return getTempoLadderSteps(createTempoLadderState(tempoLadderOptionsFromConfig(ladder))).map((step) => step.bpm);
}

function formatWhen(iso: string, locale: string): string {
	const date = new Date(iso);

	return Number.isNaN(date.getTime())
		? iso
		: date.toLocaleString(locale, {
				weekday: "short",
				day: "numeric",
				month: "short",
				hour: "2-digit",
				minute: "2-digit",
			});
}

function pendingOf(study: StudyItemData): StudyItemData["revisions"][number] | undefined {
	return study.revisions.find((revision) => revision.id === study.pendingRevision);
}

function RevisedLadder({
	study,
	snapshot,
	actions,
	translator,
}: {
	readonly study: StudyItemData;
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}): JSX.Element | null {
	const { t } = translator;
	const read = actions.study?.read;
	const pending = pendingOf(study);
	const [busy, setBusy] = useState<boolean>(false);
	const [error, setError] = useState<string>();

	const load = useCallback(
		async (_version: StudioSnapshot) => {
			if (read === undefined || study.pendingRevision === undefined || study.acceptedRevision === undefined) {
				return null;
			}

			const ladderOf = async (revision: string): Promise<TempoLadderConfig | undefined> => {
				const content = await read({ id: study.id, revision });
				const file = content.files.find((entry) => entry.name === "drill.json");

				return file === undefined ? undefined : parseDrill(JSON.parse(file.content)).tempoLadder;
			};

			return { before: await ladderOf(study.acceptedRevision), after: await ladderOf(study.pendingRevision) };
		},
		[read, study.id, study.acceptedRevision, study.pendingRevision],
	);

	const [ladders] = useLoaded(load, snapshot);

	if (pending === undefined || ladders.kind !== "ready" || ladders.value === null) {
		return null;
	}

	const { before, after } = ladders.value;

	if (before === undefined || after === undefined) {
		return null;
	}

	const clean = new Set(
		snapshot.practiceLogs.flatMap((entry) =>
			entry.blocks
				.filter((block) => block.itemId === study.id && block.revisionId === study.acceptedRevision)
				.flatMap((block) => block.cleanBpms ?? []),
		),
	);

	const decide = (action: "accept" | "drop"): void => {
		const decision = action === "accept" ? actions.study?.accept : actions.study?.drop;

		if (decision === undefined || study.pendingRevision === undefined) {
			return;
		}

		setBusy(true);
		setError(undefined);

		decision({ id: study.id, expectedRevision: study.pendingRevision }).then(
			() => {
				setBusy(false);
			},
			(cause: unknown) => {
				setBusy(false);
				setError(cause instanceof Error ? cause.message : String(cause));
			},
		);
	};

	return (
		<article className="tom-box" data-name="Revised ladder proposal" data-tom-revised-ladder={study.id}>
			<header className="tom-box-head">
				<span>{t("practiceRevisedLadder", study.title)}</span>
				<span className="tom-status main">{t("practiceProposedRevision", pending.id)}</span>
			</header>
			<div className="tom-box-body">
				{pending.reason !== undefined ? <p className="tom-practice-reason">{pending.reason}</p> : null}
				<div className="tom-practice-ladders">
					<span className="tom-study-prov">{t("practiceBefore", study.acceptedRevision ?? "")}</span>
					<div className="tom-study-ladder" data-tom-ladder="before">
						{rungs(before).map((bpm) => (
							<span key={bpm} className="tom-study-rung" data-state={clean.has(bpm) ? "clean" : "next"}>
								<span className="tom-mono">{bpm}</span>
							</span>
						))}
					</div>
					<span className="tom-study-prov">{t("practiceProposed")}</span>
					<div className="tom-study-ladder" data-tom-ladder="after">
						{rungs(after).map((bpm) => (
							<span key={bpm} className="tom-study-rung" data-state="now">
								<span className="tom-mono">{bpm}</span>
							</span>
						))}
					</div>
				</div>
			</div>
			<footer className="tom-practice-decide">
				<span className="tom-study-prov">
					{t("practiceKeptUntilAccept", `studies/${study.id}/${study.acceptedRevision ?? ""}/`)}
				</span>
				<button
					type="button"
					className="tom-btn quiet small"
					disabled={busy}
					data-tom-ladder-keep={study.id}
					onClick={() => {
						decide("drop");
					}}
				>
					{t("practiceKeep", study.acceptedRevision ?? "")}
				</button>
				<button
					type="button"
					className="tom-btn main small"
					disabled={busy}
					data-tom-ladder-accept={study.id}
					onClick={() => {
						decide("accept");
					}}
				>
					{t("practiceAcceptRevision", pending.id)}
				</button>
				{error !== undefined ? <p role="alert">{error}</p> : null}
			</footer>
		</article>
	);
}

function NextStep({
	study,
	actions,
	translator,
}: {
	readonly study: StudyItemData;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}): JSX.Element {
	const { t } = translator;
	const pending = pendingOf(study);
	const [busy, setBusy] = useState<boolean>(false);

	const decide = (action: "accept" | "drop"): void => {
		const decision = action === "accept" ? actions.study?.accept : actions.study?.drop;

		if (decision !== undefined && study.pendingRevision !== undefined) {
			setBusy(true);

			void decision({ id: study.id, expectedRevision: study.pendingRevision }).finally(() => {
				setBusy(false);
			});
		}
	};

	return (
		<li className="tom-practice-step" data-tom-next-step={study.id}>
			<div>
				<b>{study.title}</b>
				<div className="tom-study-prov">{pending?.reason ?? study.origin.request}</div>
			</div>
			<button
				type="button"
				className="tom-btn quiet small"
				disabled={busy}
				onClick={() => {
					decide("drop");
				}}
			>
				{t("practiceDrop")}
			</button>
			<button
				type="button"
				className="tom-btn small"
				disabled={busy}
				data-tom-next-accept={study.id}
				onClick={() => {
					decide("accept");
				}}
			>
				{t("practiceAccept")}
			</button>
		</li>
	);
}

function blockResult(block: Block): string {
	if (block.cleanBpms !== undefined && block.cleanBpms.length > 0) {
		return "clean";
	}

	if (block.failedBpms !== undefined && block.failedBpms.length > 0) {
		return "not-clean";
	}

	return block.checkPassed === undefined ? "" : String(block.checkPassed);
}

function LogPane({
	snapshot,
	translator,
	entries,
}: {
	readonly snapshot: StudioSnapshot;
	readonly translator: TomTranslator;
	readonly entries: readonly Entry[];
}): JSX.Element {
	const { t } = translator;

	const sessions = entries
		.map((entry) => ({ entry, best: Math.max(0, ...entry.blocks.map((block) => block.bpmAchieved ?? 0)) }))
		.filter(({ best }) => best > 0)
		.slice(0, 8)
		.reverse();

	const max = Math.max(40, ...sessions.map(({ best }) => best));
	const month = entries[0]?.date.slice(0, 7);

	return (
		<aside className="tom-practice-pane" data-name="Practice log pane">
			<div className="tom-practice-pane-head">
				<b>{t("practiceLogTitle")}</b>
				{month !== undefined ? <span className="tom-mono tom-study-prov">practice/{month}.jsonl</span> : null}
			</div>
			<span className="tom-study-prov">{t("practiceBestClean")}</span>
			<svg viewBox="0 0 300 120" width="100%" height="120" role="img" aria-label={t("practiceBestClean")}>
				{sessions.map(({ entry, best }, index) => {
					const height = Math.round((best / max) * 90);

					return (
						<g key={entry.id}>
							<rect
								x={10 + index * 36}
								y={100 - height}
								width="24"
								height={height}
								rx="3"
								fill="var(--tom-main)"
								data-tom-session-bar={best}
							/>
							<text x={22 + index * 36} y="114" textAnchor="middle" fontSize="9" fill="var(--tom-ink-3)">
								{entry.date.slice(5, 10)}
							</text>
						</g>
					);
				})}
			</svg>
			<table className="tom-library-table" data-tom-practice-table="true">
				<thead>
					<tr>
						<th scope="col">{t("practiceColDate")}</th>
						<th scope="col">{t("practiceColBlock")}</th>
						<th scope="col">BPM</th>
						<th scope="col">{t("practiceColResult")}</th>
						<th scope="col">{t("practiceColOffset")}</th>
					</tr>
				</thead>
				<tbody>
					{entries.slice(0, 12).flatMap((entry) =>
						entry.blocks.map((block, index) => (
							<tr key={`${entry.id}-${String(index)}`} data-tom-practice-row={entry.id}>
								<td className="tom-mono">{entry.date.slice(5, 10)}</td>
								<td>{block.label}</td>
								<td className="tom-mono">
									{block.cleanBpms?.[0] ?? block.failedBpms?.[0] ?? block.bpmAchieved ?? "–"}
								</td>
								<td>{blockResult(block) === "" ? "–" : t(`practiceResult_${blockResult(block)}`)}</td>
								<td className="tom-mono">
									{block.meanOffsetMs === undefined
										? "–"
										: `${block.meanOffsetMs > 0 ? "+" : ""}${String(Math.round(block.meanOffsetMs))} ms`}
								</td>
							</tr>
						)),
					)}
				</tbody>
			</table>
			<p className="tom-study-prov">{t("practiceOnlyReads", snapshot.practiceLogs.length)}</p>
		</aside>
	);
}

function WeeklyPlan({
	snapshot,
	actions,
	translator,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}): JSX.Element {
	const { t } = translator;
	const loadRoutines = useCallback(async (_version: StudioSnapshot) => actions.readRoutines(), [actions]);
	const [routines, reloadRoutines] = useLoaded(loadRoutines, snapshot);
	const [note, setNote] = useState<string>();
	const enabled = routines.kind === "ready" && routines.value.weeklyPlan;

	return (
		<section className="tom-box" data-name="Weekly plan" data-tom-weekly-plan="true">
			<header className="tom-box-head">
				<span>{t("practiceWeeklyTitle")}</span>
			</header>
			<div className="tom-box-body">
				<p className="tom-study-prov">{t("practiceWeeklyNote")}</p>
				<div className="tom-tools">
					<button
						type="button"
						className="tom-btn small"
						data-tom-propose-plan="true"
						onClick={() => {
							actions.proposeWeeklyPlan().then(
								(result) => {
									setNote(result.studyId === undefined ? t("practicePlanNone") : t("practicePlanProposed"));
								},
								(error: unknown) => {
									setNote(error instanceof Error ? error.message : String(error));
								},
							);
						}}
					>
						{t("practiceProposePlan")}
					</button>
					<label className="tom-practice-toggle">
						<input
							type="checkbox"
							checked={enabled}
							disabled={routines.kind !== "ready"}
							data-tom-routines-toggle="true"
							onChange={(event) => {
								void actions.setRoutines(event.target.checked).then(reloadRoutines);
							}}
						/>
						<span>{t("practiceRoutinesToggle")}</span>
					</label>
				</div>
				<span className="tom-study-prov" data-tom-routines-state={enabled ? "on" : "off"}>
					{enabled ? t("practiceRoutinesOn") : t("practiceRoutinesOff")}
				</span>
				{note !== undefined ? <output className="tom-study-prov">{note}</output> : null}
			</div>
		</section>
	);
}

export function PracticeLogView({
	snapshot,
	actions,
	translator,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}): JSX.Element {
	const { t } = translator;

	const entries = useMemo(
		() => [...snapshot.practiceLogs].sort((a, b) => b.date.localeCompare(a.date)),
		[snapshot.practiceLogs],
	);

	const latest = entries[0];
	const latestStudy = latest?.blocks.find((block) => block.itemId !== undefined)?.itemId;
	const topic = snapshot.topics.find((entry) => latestStudy !== undefined && entry.studyIds.includes(latestStudy));
	const pending = snapshot.studies.filter((study) => study.pendingRevision !== undefined);
	const ladders = pending.filter((study) => study.kind === "technique" && pendingOf(study)?.creator.ref === ADAPT_REF);
	const next = pending.filter((study) => !ladders.includes(study));

	return (
		<div className="tom-practice" data-tom-view="practice">
			<section className="tom-practice-main">
				{latest === undefined ? (
					<div className="tom-study-empty" data-tom-practice-empty="true">
						<h1 className="tom-display">{t("practiceEmptyTitle")}</h1>
						<p>{t("practiceEmptyBody")}</p>
					</div>
				) : (
					<header className="tom-study-header">
						<div>
							<h1 className="tom-display">{t("practiceReadTitle")}</h1>
							<p data-tom-practice-latest={latest.id}>
								{topic?.title ?? latest.blocks[0]?.label ?? ""} · {formatWhen(latest.date, translator.locale)} ·{" "}
								{t("practiceMinutes", Math.round(latest.durationMin))} ·{" "}
								{latest.source === "measured" ? t("practiceMeasured") : t("practiceReported")}
							</p>
						</div>
						{topic !== undefined ? (
							<button
								type="button"
								className="tom-btn small"
								onClick={() => {
									actions.openTopic(topic.id);
								}}
							>
								{t("practiceOpenTopic")}
							</button>
						) : null}
					</header>
				)}
				{ladders.map((study) => (
					<RevisedLadder
						key={study.id}
						study={study}
						snapshot={snapshot}
						actions={actions}
						translator={translator}
					/>
				))}
				{next.length > 0 ? (
					<section className="tom-box" data-name="Proposed next steps">
						<header className="tom-box-head">
							<span>{t("practiceNextSteps")}</span>
						</header>
						<ul className="tom-practice-steps">
							{next.map((study) => (
								<NextStep key={study.id} study={study} actions={actions} translator={translator} />
							))}
						</ul>
					</section>
				) : null}
				<WeeklyPlan snapshot={snapshot} actions={actions} translator={translator} />
			</section>
			<LogPane snapshot={snapshot} translator={translator} entries={entries} />
		</div>
	);
}

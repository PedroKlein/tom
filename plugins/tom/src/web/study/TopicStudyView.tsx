import { type JSX, useCallback, useMemo, useState } from "react";
import type { RenderBlockData, StudioSnapshot } from "../../../contract.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import type { StageKind } from "../../stages/index.ts";
import type { TomTranslator } from "../i18n.ts";
import { StudyProposalCard } from "../session/StudyCards.tsx";
import type { StudioActions } from "../types.ts";
import { LibraryStudyTable } from "./LibraryView.tsx";
import { StudyCard } from "./StudyCard.tsx";
import { useLoaded } from "./useLoaded.ts";
import "./study.css";

export interface TopicStudyViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly music: MusicI18nPreferences;
	readonly topicId: string;
}

const STAGE_KINDS: ReadonlySet<string> = new Set(["technique", "vocabulary", "genre", "probe"]);

function stageFor(snapshot: StudioSnapshot, studyId: string): StageKind {
	const ids = snapshot.studies.find((study) => study.id === studyId)?.instrumentIds ?? [];
	const families = snapshot.instruments.filter((inst) => ids.includes(inst.id)).map((inst) => inst.family);

	if (families.includes("piano")) {
		return "piano";
	}

	return families.includes("vocal") ? "vocal" : "guitar";
}

function cleanBpmsFor(snapshot: StudioSnapshot, studyId: string): number[] {
	return snapshot.practiceLogs.flatMap((entry) =>
		entry.blocks
			.filter((block) => block.itemId === studyId && block.checkPassed !== false && block.bpmAchieved !== undefined)
			.map((block) => block.bpmAchieved ?? 0),
	);
}

function columnWeight(blocks: number, kind: string): number {
	return (kind === "visual" ? 3 : 1) + blocks;
}

function formatDay(iso: string, locale: string): string {
	const date = new Date(iso);

	return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

export function TopicStudyView({ snapshot, actions, translator, music, topicId }: TopicStudyViewProps): JSX.Element {
	const { t } = translator;
	const [tab, setTab] = useState<"study" | "files">("study");

	const loadSpace = useCallback(
		async (_version: StudioSnapshot) => actions.readTopicSpace(topicId),
		[actions, topicId],
	);

	const loadLibrary = useCallback(
		async (_version: StudioSnapshot) => (tab === "files" ? actions.readLibraryIndex() : null),
		[actions, tab],
	);

	const [space, reload] = useLoaded(loadSpace, snapshot);
	const [library] = useLoaded(loadLibrary, snapshot);
	const theme = snapshot.config.theme === "dark" ? "dark" : "light";
	const studyActions = actions.study;
	const topicStudyIds = snapshot.topics.find((entry) => entry.id === topicId)?.studyIds;

	const waiting = useMemo(
		() =>
			snapshot.studies.filter(
				(study) => study.pendingRevision !== undefined && (topicStudyIds ?? []).includes(study.id),
			),
		[snapshot.studies, topicStudyIds],
	);

	const onOpenLink = useCallback(
		(entity: NonNullable<RenderBlockData["entity"]>) => {
			if (entity.collection === "studies") {
				const card = document.getElementById(`study-${entity.id}`);

				if (card !== null) {
					card.scrollIntoView({ block: "start", behavior: "smooth" });
					card.focus({ preventScroll: true });
				} else {
					actions.navigate("library");
				}

				return;
			}

			if (entity.collection === "songs") {
				actions.openStage?.(undefined, entity.id);
			} else if (entity.collection === "mix-reports") {
				actions.navigate("mix-lab");
			} else if (entity.collection === "instruments") {
				actions.navigate("settings");
			} else {
				actions.navigate("repertoire");
			}
		},
		[actions],
	);

	const view = useMemo(() => {
		if (space.kind !== "ready") {
			return undefined;
		}

		const { items } = space.value;
		const accepted = items.filter((item) => item.status === "accepted");
		const columns: [typeof accepted, typeof accepted] = [[], []];
		const weights = [0, 0];

		for (const item of accepted) {
			const target = (weights[0] ?? 0) <= (weights[1] ?? 0) * 1.25 ? 0 : 1;
			columns[target].push(item);
			weights[target] = (weights[target] ?? 0) + columnWeight(item.accepted?.blocks.length ?? 0, item.kind);
		}

		return {
			accepted,
			columns,
			dropped: items.filter((item) => item.status === "dropped"),
			edited: accepted.filter((item) => item.editedByPerson).length,
			rhythm: accepted.find((item) => item.kind === "rhythm"),
		};
	}, [space]);

	if (space.kind === "loading") {
		return (
			<div className="tom-study-space" data-tom-view="topic-study" data-tom-topic={topicId}>
				<p className="tom-muted">{t("loading")}</p>
			</div>
		);
	}

	if (space.kind === "failed" || view === undefined) {
		return (
			<div className="tom-study-space" data-tom-view="topic-study" data-tom-topic={topicId}>
				<p role="alert">{space.kind === "failed" ? space.error : t("emptyState")}</p>
			</div>
		);
	}

	const { topic, sources, heldSkillIds, checks, missing } = space.value;
	const titles = new Map(space.value.items.map((item) => [item.id, item.title]));

	const card = (item: (typeof view.accepted)[number]): JSX.Element => (
		<StudyCard
			key={item.id}
			item={item}
			translator={translator}
			music={music}
			theme={theme}
			check={checks.find((check) => check.studyId === item.id)}
			heldSkillIds={heldSkillIds}
			cleanBpms={cleanBpmsFor(snapshot, item.id)}
			titleOf={(id) => titles.get(id)}
			onOpenLink={onOpenLink}
			{...(STAGE_KINDS.has(item.kind) && item.accepted !== undefined
				? {
						onPractise: () => {
							actions.openStudyPractice(stageFor(snapshot, item.id), item.id, item.accepted?.id ?? "");
						},
					}
				: {})}
			{...(item.kind === "technique" && item.accepted !== undefined
				? {
						onLogRun: async ({ bpm, clean, durationMin, reps }) => {
							const result = await actions.logPracticeRun({
								runId: `${item.id}-${String(Date.now())}`,
								studyId: item.id,
								revision: item.accepted?.id ?? "",
								startedAt: new Date(Date.now() - durationMin * 60_000).toISOString(),
								durationMin,
								bpm,
								clean,
								reps,
							});

							return { proposed: result.proposed !== undefined };
						},
					}
				: {})}
			onAnswer={async (answer) => {
				const result = await actions.answerStudyCheck({
					studyId: item.id,
					revision: item.accepted?.id ?? "",
					...answer,
				});

				reload();

				return result;
			}}
		/>
	);

	let filesPane: JSX.Element | null = null;

	if (tab === "files") {
		const libraryNote = library.kind === "failed" ? library.error : t("loading");

		filesPane =
			library.kind === "ready" && library.value !== null ? (
				<LibraryStudyTable
					rows={library.value.studies.filter((row) => row.topicIds.includes(topic.id))}
					translator={translator}
					selected={undefined}
					onSelect={() => {
						actions.navigate("library");
					}}
				/>
			) : (
				<p className="tom-muted">{libraryNote}</p>
			);
	}

	return (
		<div className="tom-study-space" data-tom-view="topic-study" data-tom-topic={topic.id}>
			<div className="tom-study-header" data-name="Topic header">
				<div>
					<h1 className="tom-display">{topic.title}</h1>
					<p>
						{t("studyAskedOn", formatDay(topic.createdAt, translator.locale), topic.request)} ·{" "}
						{t("studyCounts", space.value.items.length, view.accepted.length, view.edited)}
						{waiting.length > 0 ? (
							<>
								{" · "}
								<button
									type="button"
									className="tom-study-inline-link"
									data-tom-waiting-link="true"
									onClick={() => {
										document.getElementById("tom-study-waiting")?.scrollIntoView({ behavior: "smooth" });
									}}
								>
									{t("studyWaitingCount", waiting.length)}
								</button>
							</>
						) : null}
					</p>
				</div>
				<div className="tom-tools">
					<fieldset className="tom-segment tom-study-fieldset">
						<legend className="tom-sr">{t("studyTabs")}</legend>
						<button
							type="button"
							aria-pressed={tab === "study"}
							data-tom-topic-tab="study"
							onClick={() => {
								setTab("study");
							}}
						>
							{t("studyTabStudy")}
						</button>
						<button
							type="button"
							aria-pressed={tab === "files"}
							data-tom-topic-tab="files"
							onClick={() => {
								setTab("files");
							}}
						>
							{t("studyTabFiles")}
						</button>
					</fieldset>
					{view.rhythm !== undefined ? (
						<button
							type="button"
							className="tom-btn main small"
							data-name="Practise in Rhythm Lab button"
							data-tom-practise-rhythm={view.rhythm.id}
							onClick={() => {
								actions.openRhythmLab?.(view.rhythm?.id);
							}}
						>
							{t("studyPractiseRhythm")}
						</button>
					) : null}
				</div>
			</div>

			{filesPane ?? (
				<>
					{view.accepted.length === 0 ? (
						<section className="tom-study-empty" data-tom-study-empty="true">
							<h2 className="tom-display">{t("studyEmptyTitle")}</h2>
							<p>{t("studyEmptyBody")}</p>
							<button
								type="button"
								className="tom-btn main"
								onClick={() => {
									actions.openTopicChat(topic.id);
								}}
							>
								{t("studyAskAboutTopic")}
							</button>
						</section>
					) : (
						<div className="tom-study-columns">
							<div className="tom-study-col">{view.columns[0].map(card)}</div>
							<div className="tom-study-col">{view.columns[1].map(card)}</div>
						</div>
					)}

					{waiting.length > 0 && studyActions !== undefined ? (
						<section
							className="tom-study-waiting"
							id="tom-study-waiting"
							data-tom-study-waiting="true"
							aria-label={t("studyWaitingTitle")}
						>
							<div className="tom-study-waiting-head">
								<b>{t("studyWaitingTitle")}</b>
								<span className="tom-study-prov">{t("studyWaitingNote")}</span>
							</div>
							<div className="tom-study-waiting-cards">
								{waiting.map((study) => (
									<StudyProposalCard
										key={study.id}
										study={study}
										revisionId={study.pendingRevision ?? ""}
										actions={studyActions}
										i18n={snapshot.config.i18n}
										theme={theme}
									/>
								))}
							</div>
						</section>
					) : null}

					{missing.length > 0 ? (
						<p role="note" className="tom-study-warn">
							{t("studyMissing", missing.map((entry) => `${entry.id}: ${entry.message}`).join("; "))}
						</p>
					) : null}

					{sources.length > 0 ? (
						<section className="tom-study-sources" aria-label={t("studySources")}>
							<h2 className="tom-study-block-title">{t("studySources")}</h2>
							<ul>
								{sources.map((source) => (
									<li key={source.id}>
										<a href={source.url} target="_blank" rel="noreferrer noopener">
											{source.note}
										</a>{" "}
										<span className="tom-study-prov">
											{t("studySourceAccessed", formatDay(source.accessedAt, translator.locale))}
										</span>
									</li>
								))}
							</ul>
						</section>
					) : null}

					{view.dropped.length > 0 ? (
						<details className="tom-study-dropped" data-tom-study-dropped="true">
							<summary>{t("studyDroppedSummary", view.dropped.length)}</summary>
							<ul>
								{view.dropped.map((item) => (
									<li key={item.id} data-tom-study-dropped-item={item.id}>
										{item.title}
									</li>
								))}
							</ul>
						</details>
					) : null}
				</>
			)}
		</div>
	);
}

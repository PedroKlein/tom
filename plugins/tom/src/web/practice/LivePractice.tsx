import { ConfirmPopover } from "@earendil-works/pi-roam/v1/web";
import type { SessionComposerHandle } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useCallback, useMemo, useRef } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { RhythmPattern } from "../../domain/index.ts";
import type { PracticeSource, StageKind } from "../../stages/index.ts";
import type { StageLive } from "../../stages/stage-control.ts";
import { TomConversation } from "../chat/TomConversation.tsx";
import { type TomChatTarget, useTomSession } from "../chat/useTomSession.ts";
import type { TomTranslator } from "../i18n.ts";
import { ReviewDraftButton } from "../learn/ReviewDraftButton.tsx";
import { TranscribeSong } from "../learn/TranscribeSong.tsx";
import { StageView } from "../stage/index.ts";
import { useLoaded } from "../study/useLoaded.ts";
import type { StudioActions } from "../types.ts";
import { RhythmLabView } from "../views/RhythmLabView.tsx";
import "../views/ask-tom.css";
import "./practice.css";
import { createStageControl, type PageStageControl, useCoachLink } from "./useCoachLink.ts";

export type PracticeTarget =
	| { readonly kind: "song"; readonly id: string }
	| { readonly kind: "study"; readonly id: string; readonly revision: string };

const STAGE_KINDS: readonly string[] = ["technique", "vocabulary", "genre", "probe"];
const STAGES: readonly StageKind[] = ["guitar", "piano", "vocal"];

export function parseStageRoute(inner: readonly string[]): {
	readonly stage: StageKind;
	readonly target?: PracticeTarget;
} {
	const [stageSegment, kind, id, revision] = inner;
	const stage = STAGES.find((candidate) => candidate === stageSegment) ?? "guitar";

	if (kind === "song" && id !== undefined) {
		return { stage, target: { kind: "song", id } };
	}

	if (kind === "study" && id !== undefined && revision !== undefined) {
		return { stage, target: { kind: "study", id, revision } };
	}

	return { stage };
}

function scoreView(state: StageLive, { t }: TomTranslator): string {
	if (state.layers === undefined) {
		return t("coachNoScore");
	}

	if (state.layers.tab !== true) {
		return t("scoreViewStaff");
	}

	return state.layers.standardStaff === true ? t("scoreViewBoth") : t("scoreViewTab");
}

function seesLine(state: StageLive, source: PracticeSource, translator: TomTranslator): string {
	const { t } = translator;
	const stageNames = { guitar: t("stageGuitar"), piano: t("stagePiano"), vocal: t("stageVocal") } as const;
	const minutes = Math.floor(state.timeSec / 60);
	const clock = `${String(minutes)}:${String(Math.floor(state.timeSec - minutes * 60)).padStart(2, "0")}`;
	const section = source.sections?.find((entry) => entry.id === state.sectionId);
	const muted = state.stems.filter((stem) => stem.muted).map((stem) => stem.id);
	const soloed = state.stems.filter((stem) => stem.solo).map((stem) => stem.id);
	const view = scoreView(state, translator);

	return [
		stageNames[state.stage],
		`${clock} ${state.playing ? t("coachPlaying") : t("coachPaused")}`,
		...(section === undefined ? [] : [section.label]),
		...(state.bar === undefined ? [] : [t("coachBar", state.bar)]),
		...(state.loop === null ? [] : [t("coachLoop", state.loop.label)]),
		`${String(state.speedPercent)}%`,
		...(muted.length === 0 ? [] : [t("coachMuted", muted.join(", "))]),
		...(soloed.length === 0 ? [] : [t("coachSolo", soloed.join(", "))]),
		view,
	].join(" · ");
}

function chatTarget(song: string | undefined, topic: string | undefined): TomChatTarget {
	if (song !== undefined) {
		return { song };
	}

	return topic === undefined ? {} : { topic };
}

function StageCoach({
	snapshot,
	source,
	control,
	translator,
}: {
	readonly snapshot: StudioSnapshot;
	readonly source: PracticeSource;
	readonly control: PageStageControl;
	readonly translator: TomTranslator;
}): JSX.Element | null {
	const { t } = translator;
	const topic = snapshot.topics.find((entry) => entry.id === source.topicId);
	const song = source.songId;
	const chat = useTomSession(chatTarget(song, topic?.id), true);
	const session = chat.state;
	const live = useCoachLink(song !== undefined && session.kind === "ready" ? session.workspace : undefined, control);
	const composer = useRef<SessionComposerHandle>(null);
	const noop = useCallback(() => undefined, []);

	if (session.kind !== "ready") {
		return null;
	}

	return (
		<div className="tom-stage-chat-embed" data-tom-stage-session={session.workspace} data-tom-stage-coach={song}>
			{song === undefined ? null : (
				<div className="tom-stage-coach-head" data-name="Coach session">
					<div>
						<strong>{t("coachTitle", source.title)}</strong>
						<span className="tom-muted">{t("coachSongChat")}</span>
					</div>
					{chat.reset === undefined ? null : (
						<ConfirmPopover
							trigger={
								<button type="button" className="tom-btn small quiet" data-tom-chat-reset="true">
									{t("chatReset")}
								</button>
							}
							title={t("chatResetTitle")}
							text={t("coachResetSong", source.title)}
							act={t("chatResetAct")}
							data={{ "data-tom-chat-reset-confirm": "true" }}
							onConfirm={chat.reset}
						/>
					)}
				</div>
			)}
			{live === undefined ? null : (
				<p className="tom-stage-coach-sees" data-tom-coach-sees="true">
					<strong>{t("coachSees")}</strong> {seesLine(live, source, translator)}
				</p>
			)}
			<TomConversation
				key={session.workspace}
				workspace={session.workspace}
				composer={composer}
				onOpen={noop}
				onAnswered={noop}
			/>
		</div>
	);
}

function StagePicker({
	snapshot,
	actions,
	translator,
	stage,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly stage: StageKind;
}): JSX.Element {
	const { t } = translator;

	const items = snapshot.studies.filter(
		(study) => study.acceptedRevision !== undefined && STAGE_KINDS.includes(study.kind),
	);

	return (
		<section className="tom-box" data-tom-stage-picker="true" aria-labelledby="tom-stage-picker-title">
			<div className="tom-box-head">
				<span id="tom-stage-picker-title">{t("stagePickTitle")}</span>
			</div>
			<div className="tom-box-body">
				{snapshot.songs.length === 0 && items.length === 0 ? (
					<p className="tom-muted" data-tom-stage-picker-empty="true">
						{t("stagePickEmpty")}
					</p>
				) : null}
				{snapshot.songs.map((song) => (
					<button
						type="button"
						key={song.id}
						className="tom-study-link"
						data-tom-stage-pick-song={song.id}
						onClick={() => {
							actions.openStage?.(stage, song.id);
						}}
					>
						<span>{song.title}</span>
						<span className="tom-mono tom-study-prov">songs/{song.id}/</span>
					</button>
				))}
				{items.map((study) => (
					<button
						type="button"
						key={study.id}
						className="tom-study-link"
						data-tom-stage-pick-study={study.id}
						onClick={() => {
							actions.openStudyPractice(stage, study.id, study.acceptedRevision ?? "");
						}}
					>
						<span>{study.title}</span>
						<span className="tom-mono tom-study-prov">
							studies/{study.id}/{study.acceptedRevision}
						</span>
					</button>
				))}
				<div className="tom-tools">
					<button
						type="button"
						className="tom-btn small"
						onClick={() => {
							actions.navigate("home");
						}}
					>
						{t("stageAskTom")}
					</button>
				</div>
			</div>
		</section>
	);
}

export function StagePage({
	snapshot,
	actions,
	translator,
	inner,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly inner: readonly string[];
}): JSX.Element {
	const routeKey = inner.join("/");
	const { stage, target } = parseStageRoute(inner);

	const load = useCallback(
		async (_version: StudioSnapshot): Promise<PracticeSource | null> => {
			const route = parseStageRoute(routeKey.split("/"));

			if (route.target === undefined) {
				return null;
			}

			const raw = await actions.readPracticeSource(
				route.target.kind === "song"
					? { songId: route.target.id, stage: route.stage }
					: { studyId: route.target.id, revision: route.target.revision, stage: route.stage },
			);

			return JSON.parse(raw) as PracticeSource;
		},
		[actions, routeKey],
	);

	const [source] = useLoaded(load, snapshot);
	const control = useMemo(() => createStageControl(), []);

	if (target === undefined) {
		return (
			<div data-tom-view="stage">
				<StagePicker snapshot={snapshot} actions={actions} translator={translator} stage={stage} />
			</div>
		);
	}

	if (source.kind === "failed") {
		return (
			<div className="tom-stage-state" data-tom-view="stage">
				<p role="alert">{source.error}</p>
				<StagePicker snapshot={snapshot} actions={actions} translator={translator} stage={stage} />
			</div>
		);
	}

	if (source.kind === "loading" || source.value === null) {
		return (
			<div className="tom-stage-state" data-tom-view="stage">
				<p className="tom-muted">{translator.t("loading")}</p>
			</div>
		);
	}

	const practice = source.value;

	return (
		<StageView
			key={`${stage}:${practice.sourcePath}`}
			snapshot={snapshot}
			actions={actions}
			translator={translator}
			initialStage={stage}
			source={practice}
			control={control}
			draftAction={
				practice.songId === undefined ? undefined : (
					<ReviewDraftButton songId={practice.songId} title={practice.title} translator={translator} />
				)
			}
			chatSlot={<StageCoach snapshot={snapshot} source={practice} control={control} translator={translator} />}
			scoreSlot={
				practice.songId !== undefined &&
				practice.scoreSource === undefined &&
				(practice.audioUrl !== undefined || Object.keys(practice.stemUrls ?? {}).length > 0) ? (
					<TranscribeSong
						songId={practice.songId}
						translator={translator}
						onScore={() => {
							void actions.refresh();
						}}
					/>
				) : undefined
			}
			{...(practice.topicId !== undefined
				? {
						onBack: () => {
							actions.openTopic(practice.topicId ?? "");
						},
						backLabel: snapshot.topics.find((topic) => topic.id === practice.topicId)?.title ?? "",
					}
				: {})}
		/>
	);
}

interface LibraryPattern {
	readonly studyId: string;
	readonly revision: string;
	readonly title: string;
	readonly topicId?: string;
	readonly pattern: RhythmPattern;
}

export function RhythmPage({
	snapshot,
	actions,
	translator,
	studyId,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly studyId: string | undefined;
}): JSX.Element {
	const load = useCallback(
		async (_version: StudioSnapshot) => JSON.parse(await actions.readRhythmLibrary()) as LibraryPattern[],
		[actions],
	);

	const [patterns] = useLoaded(load, snapshot);
	const libraryPatterns = useMemo(() => (patterns.kind === "ready" ? patterns.value : []), [patterns]);

	if (patterns.kind === "failed") {
		return <p role="alert">{patterns.error}</p>;
	}

	if (patterns.kind === "loading") {
		return <p className="tom-muted">{translator.t("loading")}</p>;
	}

	return (
		<div data-tom-view="rhythm">
			<RhythmLabView
				key={studyId ?? ""}
				libraryPatterns={libraryPatterns}
				{...(studyId !== undefined ? { initialStudyId: studyId } : {})}
				translator={translator}
				onOpenTopic={actions.openTopic}
				onAskTom={() => {
					actions.navigate("home");
				}}
				onLogTake={async (id, revision, take) => {
					await actions.logPracticeRun({
						runId: `${id}-take-${String(Date.now())}`,
						studyId: id,
						revision,
						startedAt: new Date(Date.now() - take.durationMin * 60_000).toISOString(),
						durationMin: take.durationMin,
						bpm: take.bpm,
						take: { meanOffsetMs: take.meanOffsetMs, pocketPercent: take.pocketPercent, hits: take.hits },
					});
				}}
				onSavePattern={async (id, revision, pattern) => {
					await actions.savePracticePattern({ studyId: id, revision, pattern: JSON.stringify(pattern) });
				}}
			/>
		</div>
	);
}

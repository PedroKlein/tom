import type { SessionComposerHandle } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useCallback, useMemo, useRef } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { RhythmPattern } from "../../domain/index.ts";
import type { PracticeSource, StageKind } from "../../stages/index.ts";
import { TomConversation } from "../chat/TomConversation.tsx";
import { useTomSession } from "../chat/useTomSession.ts";
import type { TomTranslator } from "../i18n.ts";
import { TranscribeSong } from "../learn/TranscribeSong.tsx";
import { StageView } from "../stage/index.ts";
import { useLoaded } from "../study/useLoaded.ts";
import type { StudioActions } from "../types.ts";
import { RhythmLabView } from "../views/RhythmLabView.tsx";
import "../views/ask-tom.css";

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

function StageChat({
	snapshot,
	topicId,
}: {
	readonly snapshot: StudioSnapshot;
	readonly topicId: string | undefined;
}): JSX.Element | null {
	const topic = snapshot.topics.find((entry) => entry.id === topicId);
	const session = useTomSession(topic, true).state;
	const composer = useRef<SessionComposerHandle>(null);
	const noop = useCallback(() => undefined, []);

	if (session.kind !== "ready") {
		return null;
	}

	return (
		<div className="tom-stage-chat-embed" data-tom-stage-session={session.workspace}>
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

	if (target === undefined) {
		return (
			<div data-tom-view="stage">
				<StagePicker snapshot={snapshot} actions={actions} translator={translator} stage={stage} />
			</div>
		);
	}

	if (source.kind === "failed") {
		return (
			<div data-tom-view="stage">
				<p role="alert">{source.error}</p>
				<StagePicker snapshot={snapshot} actions={actions} translator={translator} stage={stage} />
			</div>
		);
	}

	if (source.kind === "loading" || source.value === null) {
		return (
			<div data-tom-view="stage">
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
			chatSlot={<StageChat snapshot={snapshot} topicId={practice.topicId} />}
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

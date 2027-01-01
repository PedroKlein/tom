import { BACKGROUND_CONTEXT, type FacetSelf, type Static } from "@earendil-works/pi-roam/v1";
import { homePath, navigate, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useMemo, useState } from "react";
import { type StudioSnapshot, TomApp, TomStudio } from "../../../contract.ts";
import type {
	EditStudyInputSchema,
	LearnerUpdateData,
	PracticeTargetData,
	StudyItemData,
	StudyRevisionContentSchema,
} from "../../agent/schemas.ts";
import type { TomMusicI18nConfig } from "../../config/index.ts";
import {
	LearnerUpdateEntry,
	type LearnerUpdateEntryData,
	PracticeOpenEntry,
	type PracticeOpenEntryData,
	StudyProposalEntry,
	type StudyProposalEntryData,
	type TopicContinuationData,
	TopicContinuationEntry,
} from "../../session/entries.ts";
import { createTomTranslator, type TomTranslator } from "../i18n.ts";
import { TOPIC_CHAT } from "../route.ts";
import { canDecideLearnerUpdate, practiceRoute, studyCardState } from "./study-card-state.ts";
import "./music-session.css";
import "./study-cards.css";

type Theme = "light" | "dark";
type EvidenceRef = StudyItemData["revisions"][number]["evidenceRefs"][number];
type RevisionContent = Static<typeof StudyRevisionContentSchema>;
type EditStudyInput = Static<typeof EditStudyInputSchema>;

export interface StudyCardActions {
	readonly accept: (input: { id: string; expectedRevision: string }) => Promise<unknown>;
	readonly drop: (input: { id: string; expectedRevision: string }) => Promise<unknown>;
	readonly edit: (input: EditStudyInput) => Promise<unknown>;
	readonly read: (input: { id: string; revision: string }) => Promise<RevisionContent>;
}

const DEFAULT_I18N: TomMusicI18nConfig = {
	locale: "en",
	noteConvention: "letter",
	chordConvention: "international",
	bilingualMode: { enabled: false },
};

const STATE_KEYS = {
	proposed: "cardStateProposed",
	accepted: "cardStateAccepted",
	dropped: "cardStateDropped",
	superseded: "cardStateSuperseded",
	missing: "cardStateMissing",
} as const;

export const STUDY_KIND_KEYS: Readonly<Record<StudyItemData["kind"], string>> = {
	genre: "cardKindGenre",
	rhythm: "cardKindRhythm",
	technique: "cardKindTechnique",
	ear: "cardKindEar",
	vocabulary: "cardKindVocabulary",
	"skill-path": "cardKindSkillPath",
	probe: "cardKindProbe",
	explanation: "cardKindExplanation",
	plan: "cardKindPlan",
	visual: "cardKindVisual",
};

const SOURCE_KEYS: Readonly<Record<EvidenceRef["source"], string>> = {
	measured: "cardEvidenceMeasured",
	"human-reported": "cardEvidenceHumanReported",
	"agent-inferred": "cardEvidenceAgentInferred",
};

const TARGET_KEYS: Readonly<Record<PracticeTargetData, string>> = {
	"guitar-stage": "cardPracticeGuitarStage",
	"piano-stage": "cardPracticePianoStage",
	"vocal-stage": "cardPracticeVocalStage",
	"rhythm-lab": "cardPracticeRhythmLab",
};

const GOAL_STATUS_KEYS = { active: "cardGoalActive", paused: "cardGoalPaused", done: "cardGoalDone" } as const;
const PRIORITY_KEYS = { high: "cardPriorityHigh", normal: "cardPriorityNormal", low: "cardPriorityLow" } as const;

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

interface Runner {
	readonly busy: boolean;
	readonly error: string | null;
	readonly run: <T>(call: () => Promise<T>) => Promise<{ readonly value: T } | null>;
}

function useRunner(): Runner {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const run = async <T,>(call: () => Promise<T>): Promise<{ readonly value: T } | null> => {
		setBusy(true);
		setError(null);

		try {
			return { value: await call() };
		} catch (caught) {
			setError(errorText(caught));

			return null;
		} finally {
			setBusy(false);
		}
	};

	return { busy, error, run };
}

function EvidenceList({
	refs,
	tr,
}: {
	readonly refs: readonly EvidenceRef[];
	readonly tr: TomTranslator;
}): JSX.Element {
	return (
		<section className="tom-sc-sec">
			<h4>{tr.t("cardEvidence")}</h4>
			<ul className="tom-sc-list">
				{refs.map((ref) => (
					<li key={`${ref.kind}-${ref.id}-${ref.source}`} data-tom-evidence={ref.id}>
						<span className="tom-sc-evidence" data-tom-evidence-source={ref.source}>
							{tr.t(SOURCE_KEYS[ref.source])}
						</span>
						<code>
							{ref.kind}:{ref.id}
						</code>
						{ref.note !== undefined ? <span className="tom-sc-muted">{ref.note}</span> : null}
					</li>
				))}
			</ul>
		</section>
	);
}

function RevisionDetails({
	content,
	showDiff,
	tr,
}: {
	readonly content: RevisionContent;
	readonly showDiff: boolean;
	readonly tr: TomTranslator;
}): JSX.Element {
	const diffs = showDiff ? content.diffFromAccepted.filter((diff) => diff.change !== "same") : [];

	return (
		<div className="tom-sc-details" data-tom-study-details="true">
			<section className="tom-sc-sec">
				<h4>{tr.t("cardSources")}</h4>
				{content.sources.length === 0 ? (
					<p className="tom-sc-muted">{tr.t("cardNoSources")}</p>
				) : (
					<ul className="tom-sc-list">
						{content.sources.map((source) => (
							<li key={source.id} data-tom-study-source={source.id}>
								<a href={source.url} target="_blank" rel="noreferrer">
									{source.note.length > 0 ? source.note : source.url}
								</a>
								<span className="tom-sc-muted">{tr.t("cardSourceAccessed", source.accessedAt)}</span>
							</li>
						))}
					</ul>
				)}
			</section>

			{diffs.length > 0 ? (
				<section className="tom-sc-sec" data-tom-study-diff="true">
					<h4>{tr.t("cardDiff")}</h4>
					{diffs.map((diff) => (
						<div key={diff.name} className="tom-sc-diff" data-tom-diff-file={diff.name}>
							<div className="tom-sc-diff-name">
								<code>{diff.name}</code> <span className="tom-sc-muted">{diff.change}</span>
							</div>
							<pre>
								{diff.lines
									.filter((line) => line.op !== "same")
									.map((line, index) => (
										<span key={`${String(index)}-${line.op}`} className="tom-sc-diff-line" data-op={line.op}>
											{line.op === "add" ? "+ " : "- "}
											{line.text}
											{"\n"}
										</span>
									))}
							</pre>
						</div>
					))}
				</section>
			) : null}

			{content.files.map((file) => (
				<details key={file.name} className="tom-sc-preview" data-tom-study-preview={file.name}>
					<summary>{tr.t("cardPreviewFile", file.name)}</summary>
					<pre>{file.content}</pre>
				</details>
			))}
		</div>
	);
}

export interface StudyProposalCardProps {
	readonly study: StudyItemData;
	readonly revisionId: string;
	readonly actions: StudyCardActions;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: Theme;
}

export function StudyProposalCard({
	study,
	revisionId,
	actions,
	i18n = DEFAULT_I18N,
	theme = "light",
}: StudyProposalCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const state = studyCardState(study, revisionId);
	const revision = study.revisions.find((candidate) => candidate.id === revisionId);
	const { busy, error, run } = useRunner();
	const [content, setContent] = useState<RevisionContent | null>(null);
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState<Record<string, string> | null>(null);

	const load = async (): Promise<RevisionContent | null> => {
		if (content !== null) {
			return content;
		}

		const loaded = await run(async () => actions.read({ id: study.id, revision: revisionId }));

		if (loaded === null) {
			return null;
		}

		setContent(loaded.value);

		return loaded.value;
	};

	const toggleDetails = async (): Promise<void> => {
		if (!open && (await load()) === null) {
			return;
		}

		setOpen(!open);
	};

	const startEdit = async (): Promise<void> => {
		const loaded = await load();

		if (loaded !== null) {
			setDraft(Object.fromEntries(loaded.files.map((file) => [file.name, file.content])));
		}
	};

	const saveEdit = async (): Promise<void> => {
		if (draft === null || content === null || revision === undefined) {
			return;
		}

		const saved = await run(async () =>
			actions.edit({
				id: study.id,
				expectedRevision: revisionId,
				files: content.files.map((file) => ({ name: file.name, content: draft[file.name] ?? file.content })),
				blocks: structuredClone(revision.blocks),
			}),
		);

		if (saved !== null) {
			setDraft(null);
		}
	};

	const decision = { id: study.id, expectedRevision: revisionId };

	return (
		<article
			className="tom-session-surface tom-s-card tom-sc-card"
			data-tom-theme={theme}
			data-tom-study-card={study.id}
			data-tom-study-revision={revisionId}
			data-tom-study-state={state.revisionState}
			aria-busy={busy}
		>
			<header className="tom-s-card-head">
				<div>
					<span>{study.title}</span>
					<div className="tom-s-card-meta">
						<span>{tr.t("cardStudyKind", tr.t(STUDY_KIND_KEYS[study.kind]))}</span>
						<span data-tom-study-creator={revision?.creator.kind ?? study.creator.kind}>
							{tr.t(
								(revision?.creator.kind ?? study.creator.kind) === "agent"
									? "cardCreatorAgent"
									: "cardCreatorHuman",
							)}
						</span>
						<code>{revisionId}</code>
					</div>
				</div>
				<span className="tom-sc-status" data-state={state.revisionState}>
					{tr.t(STATE_KEYS[state.revisionState])}
				</span>
			</header>

			{state.acceptedNewer ? (
				<p className="tom-sc-note" data-tom-study-accepted-newer="true">
					{tr.t("cardAcceptedNewer")}
				</p>
			) : null}

			<section className="tom-sc-sec">
				<h4>{tr.t("cardAskedFor")}</h4>
				<blockquote className="tom-sc-quote">{study.origin.request}</blockquote>
			</section>

			{revision?.reason !== undefined ? (
				<section className="tom-sc-sec">
					<h4>{tr.t("cardReason")}</h4>
					<p>{revision.reason}</p>
				</section>
			) : null}

			{revision !== undefined && revision.evidenceRefs.length > 0 ? (
				<EvidenceList refs={revision.evidenceRefs} tr={tr} />
			) : null}

			{revision?.uncertainty !== undefined ? (
				<section className="tom-sc-sec" data-tom-study-uncertainty="true">
					<h4>{tr.t("cardUncertainty")}</h4>
					<p>{revision.uncertainty}</p>
				</section>
			) : null}

			{revision !== undefined ? (
				<section className="tom-sc-sec">
					<h4>{tr.t("cardFiles")}</h4>
					<ul className="tom-sc-files">
						{revision.files.map((file) => (
							<li key={file.name}>
								<code>{file.name}</code>
							</li>
						))}
					</ul>
				</section>
			) : null}

			{open && content !== null ? <RevisionDetails content={content} showDiff={state.isUpdate} tr={tr} /> : null}

			{draft !== null && content !== null ? (
				<div className="tom-sc-editor" data-tom-study-editor="true">
					{content.files.map((file) => (
						<label key={file.name} className="tom-sc-field">
							<span>{tr.t("cardEditFileLabel", file.name)}</span>
							<textarea
								data-tom-study-edit-file={file.name}
								value={draft[file.name] ?? ""}
								disabled={busy}
								rows={Math.min(16, Math.max(4, (draft[file.name] ?? "").split("\n").length + 1))}
								onChange={(event) => {
									setDraft({ ...draft, [file.name]: event.target.value });
								}}
							/>
						</label>
					))}
				</div>
			) : null}

			{error !== null ? (
				<p className="tom-sc-error" role="alert" data-tom-study-error="true">
					{error}
				</p>
			) : null}

			<footer className="tom-sc-foot">
				<button
					type="button"
					className="tom-s-btn quiet"
					data-tom-study-details-toggle="true"
					aria-expanded={open}
					disabled={busy}
					onClick={() => void toggleDetails()}
				>
					{tr.t(open ? "cardHideDetails" : "cardShowDetails")}
				</button>

				{busy ? <span className="tom-sc-muted">{tr.t("cardWorking")}</span> : null}

				{state.canDecide && draft === null ? (
					<span className="tom-sc-actions">
						<button
							type="button"
							className="tom-s-btn quiet"
							data-tom-study-drop="true"
							disabled={busy}
							onClick={() => void run(async () => actions.drop(decision))}
						>
							{tr.t("cardDrop")}
						</button>
						<button
							type="button"
							className="tom-s-btn"
							data-tom-study-edit="true"
							disabled={busy}
							onClick={() => void startEdit()}
						>
							{tr.t("cardEdit")}
						</button>
						<button
							type="button"
							className="tom-s-btn main"
							data-tom-study-accept="true"
							disabled={busy}
							onClick={() => void run(async () => actions.accept(decision))}
						>
							{tr.t("cardAccept")}
						</button>
					</span>
				) : null}

				{state.canDecide && draft !== null ? (
					<span className="tom-sc-actions">
						<button
							type="button"
							className="tom-s-btn quiet"
							data-tom-study-edit-cancel="true"
							disabled={busy}
							onClick={() => {
								setDraft(null);
							}}
						>
							{tr.t("cardCancelEdit")}
						</button>
						<button
							type="button"
							className="tom-s-btn main"
							data-tom-study-edit-save="true"
							disabled={busy}
							onClick={() => void saveEdit()}
						>
							{tr.t("cardSaveEdit")}
						</button>
					</span>
				) : null}
			</footer>
		</article>
	);
}

export interface LearnerUpdateCardProps {
	readonly update: LearnerUpdateData;
	readonly decide: (input: { id: string; action: "accept" | "drop" }) => Promise<unknown>;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: Theme;
}

function LearnerChange({
	change,
	tr,
}: {
	readonly change: LearnerUpdateData["change"];
	readonly tr: TomTranslator;
}): JSX.Element {
	if (change.target === "goals") {
		return (
			<ul className="tom-sc-list" data-tom-learner-goals="true">
				{change.goals.map((goal) => (
					<li key={goal.id}>
						<span>{goal.text}</span>
						<span className="tom-sc-muted">
							{tr.t("cardGoalMeta", tr.t(GOAL_STATUS_KEYS[goal.status]), tr.t(PRIORITY_KEYS[goal.priority]))}
							{goal.deadline !== undefined ? ` · ${tr.t("cardGoalDeadline", goal.deadline)}` : ""}
						</span>
					</li>
				))}
			</ul>
		);
	}

	if (change.target === "instrument") {
		return (
			<dl className="tom-sc-kv" data-tom-learner-instrument="true">
				<div>
					<dt>{tr.t("proposalInstrument")}</dt>
					<dd>{change.instrument.name}</dd>
				</div>
				<div>
					<dt>{tr.t("proposalInstrumentFamily")}</dt>
					<dd>{tr.t(`proposalFamily${change.instrument.family}`)}</dd>
				</div>
				{change.instrument.tuning === undefined ? null : (
					<div>
						<dt>{tr.t("proposalInstrumentTuning")}</dt>
						<dd>{change.instrument.tuning}</dd>
					</div>
				)}
			</dl>
		);
	}

	const { profile } = change;

	const fields: [string, string | undefined][] = [
		["cardProfileTime", profile.availableTime],
		["cardProfileAccessibility", profile.accessibility],
		["cardProfileNotes", profile.notes],
	];

	return (
		<dl className="tom-sc-kv" data-tom-learner-profile="true">
			{profile.instruments.map((instrument) => (
				<div key={instrument.instrumentId}>
					<dt>
						<code>{instrument.instrumentId}</code>
					</dt>
					<dd>
						{[
							instrument.comfortableRange !== undefined
								? tr.t("cardProfileRange", instrument.comfortableRange)
								: undefined,
							instrument.notes,
						]
							.filter((part) => part !== undefined)
							.join(" · ")}
					</dd>
				</div>
			))}
			{fields
				.filter((field): field is [string, string] => field[1] !== undefined)
				.map(([key, value]) => (
					<div key={key}>
						<dt>{tr.t(key)}</dt>
						<dd>{value}</dd>
					</div>
				))}
		</dl>
	);
}

export function LearnerUpdateCard({
	update,
	decide,
	i18n = DEFAULT_I18N,
	theme = "light",
}: LearnerUpdateCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const { busy, error, run } = useRunner();
	const stateLabel = tr.t(STATE_KEYS[update.state]);

	return (
		<article
			className="tom-session-surface tom-s-card tom-sc-card"
			data-tom-theme={theme}
			data-tom-learner-card={update.id}
			data-tom-learner-state={update.state}
			aria-busy={busy}
		>
			<header className="tom-s-card-head">
				<span>
					{tr.t(
						{ goals: "cardLearnerGoals", profile: "cardLearnerProfile", instrument: "proposalLearnerInstrument" }[
							update.change.target
						],
					)}
				</span>
				<span className="tom-sc-status" data-state={update.state}>
					{update.decision !== undefined ? tr.t("cardLearnerDecided", stateLabel, update.decision.at) : stateLabel}
				</span>
			</header>

			<section className="tom-sc-sec">
				<h4>{tr.t("cardReason")}</h4>
				<p>{update.reason}</p>
			</section>

			<LearnerChange change={update.change} tr={tr} />

			{update.evidenceRefs.length > 0 ? <EvidenceList refs={update.evidenceRefs} tr={tr} /> : null}

			{error !== null ? (
				<p className="tom-sc-error" role="alert" data-tom-learner-error="true">
					{error}
				</p>
			) : null}

			{canDecideLearnerUpdate(update) ? (
				<footer className="tom-sc-foot">
					{busy ? <span className="tom-sc-muted">{tr.t("cardWorking")}</span> : <span />}
					<span className="tom-sc-actions">
						<button
							type="button"
							className="tom-s-btn quiet"
							data-tom-learner-drop="true"
							disabled={busy}
							onClick={() => void run(async () => decide({ id: update.id, action: "drop" }))}
						>
							{tr.t("cardDrop")}
						</button>
						<button
							type="button"
							className="tom-s-btn main"
							data-tom-learner-accept="true"
							disabled={busy}
							onClick={() => void run(async () => decide({ id: update.id, action: "accept" }))}
						>
							{tr.t("cardAccept")}
						</button>
					</span>
				</footer>
			) : null}
		</article>
	);
}

export interface PracticeOpenCardProps {
	readonly data: PracticeOpenEntryData;
	readonly onOpen: (segments: readonly string[]) => void;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: Theme;
}

export function PracticeOpenCard({
	data,
	onOpen,
	i18n = DEFAULT_I18N,
	theme = "light",
}: PracticeOpenCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const target = data.target as PracticeTargetData;
	const targetLabel = tr.t(TARGET_KEYS[target]);

	return (
		<article
			className="tom-session-surface tom-s-card tom-sc-card"
			data-tom-theme={theme}
			data-tom-practice-card={data.studyId}
			data-tom-practice-target={data.target}
		>
			<header className="tom-s-card-head">
				<div>
					<span>{data.title}</span>
					<div className="tom-s-card-meta">
						<span>{tr.t("cardPracticeTitle")}</span>
						<span>{targetLabel}</span>
						<span>{tr.t("cardPracticeOn", data.instrumentName)}</span>
					</div>
				</div>
				<button
					type="button"
					className="tom-s-btn main"
					data-tom-practice-open="true"
					onClick={() => {
						onOpen(practiceRoute(target, data.studyId, data.revision));
					}}
				>
					{tr.t("cardPracticeOpen", targetLabel)}
				</button>
			</header>
		</article>
	);
}

export interface TopicContinuationCardProps {
	readonly data: TopicContinuationData;
	readonly onOpen: (topicId: string) => void;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: Theme;
	readonly missingFrom?: string | undefined;
}

export function TopicContinuationCard({
	data,
	onOpen,
	i18n = DEFAULT_I18N,
	theme = "light",
	missingFrom,
}: TopicContinuationCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);

	return (
		<article
			className="tom-session-surface tom-s-card tom-sc-card"
			data-tom-theme={theme}
			data-tom-topic-continuation={data.topicId}
		>
			<header className="tom-s-card-head">
				<span>{tr.t("cardTopicContinued", data.title)}</span>
				{missingFrom === undefined ? (
					<button
						type="button"
						className="tom-s-btn main"
						data-tom-topic-continuation-open="true"
						aria-label={tr.t("cardTopicOpenNamed", data.title)}
						onClick={() => {
							onOpen(data.topicId);
						}}
					>
						{tr.t("cardTopicOpen")}
					</button>
				) : null}
			</header>
			{missingFrom === undefined ? null : (
				<p className="tom-sc-muted" data-tom-topic-continuation-missing="true">
					{tr.t("cardTopicMissing", data.title, missingFrom)}
				</p>
			)}
		</article>
	);
}

const SNAPSHOT_READ = ["snapshot"] as const;

function themeOf(snapshot: StudioSnapshot | null): Theme {
	return snapshot?.config.theme === "dark" ? "dark" : "light";
}

function MissingCard({ text, theme }: { readonly text: string; readonly theme: Theme }): JSX.Element {
	return (
		<article className="tom-session-surface tom-s-card tom-sc-card" data-tom-theme={theme}>
			<p className="tom-sc-muted">{text}</p>
		</article>
	);
}

export function StudyProposalEntryCard({ entry }: EntryRendererProps<StudyProposalEntryData>): JSX.Element | null {
	const hold = useHeld(TomStudio, {}, SNAPSHOT_READ);
	const plain = hold.kind === "ready" ? hold.held.plain : null;

	const actions = useMemo<StudyCardActions | null>(
		() =>
			plain === null
				? null
				: {
						accept: async (input) => plain.acceptStudy(input, BACKGROUND_CONTEXT),
						drop: async (input) => plain.dropStudy(input, BACKGROUND_CONTEXT),
						edit: async (input) => plain.editStudy(input, BACKGROUND_CONTEXT),
						read: async (input) => plain.readStudyRevision(input, BACKGROUND_CONTEXT),
					},
		[plain],
	);

	if (hold.kind !== "ready" || actions === null) {
		return null;
	}

	const { snapshot } = hold.held.data;
	const study = snapshot.studies.find((candidate) => candidate.id === entry.data.studyId);

	if (study === undefined) {
		const tr = createTomTranslator(snapshot.config.i18n);

		return <MissingCard text={`${entry.data.title}: ${tr.t("cardStudyMissing")}`} theme={themeOf(snapshot)} />;
	}

	return (
		<StudyProposalCard
			study={study}
			revisionId={entry.data.revision}
			actions={actions}
			i18n={snapshot.config.i18n}
			theme={themeOf(snapshot)}
		/>
	);
}

export function LearnerUpdateEntryCard({ entry }: EntryRendererProps<LearnerUpdateEntryData>): JSX.Element | null {
	const hold = useHeld(TomStudio, {}, SNAPSHOT_READ);

	if (hold.kind !== "ready") {
		return null;
	}

	const { plain } = hold.held;
	const { snapshot } = hold.held.data;
	const update = snapshot.learnerUpdates.find((candidate) => candidate.id === entry.data.updateId);

	if (update === undefined) {
		const tr = createTomTranslator(snapshot.config.i18n);

		return <MissingCard text={tr.t("cardLearnerMissing")} theme={themeOf(snapshot)} />;
	}

	return (
		<LearnerUpdateCard
			update={update}
			decide={async (input) => plain.decideLearnerUpdate(input, BACKGROUND_CONTEXT)}
			i18n={snapshot.config.i18n}
			theme={themeOf(snapshot)}
		/>
	);
}

export function PracticeOpenEntryCard({ entry }: EntryRendererProps<PracticeOpenEntryData>): JSX.Element {
	const hold = useHeld(TomStudio, {}, SNAPSHOT_READ);
	const snapshot = hold.kind === "ready" ? hold.held.data.snapshot : null;

	return (
		<PracticeOpenCard
			data={entry.data}
			onOpen={(segments) => {
				navigate(homePath([...segments], TomApp));
			}}
			i18n={snapshot?.config.i18n ?? DEFAULT_I18N}
			theme={themeOf(snapshot)}
		/>
	);
}

export function TopicContinuationEntryCard({ entry }: EntryRendererProps<TopicContinuationData>): JSX.Element {
	const hold = useHeld(TomStudio, {}, SNAPSHOT_READ);
	const snapshot = hold.kind === "ready" ? hold.held.data.snapshot : null;

	return (
		<TopicContinuationCard
			data={entry.data}
			onOpen={(topicId) => {
				navigate(homePath(["~topic", topicId, TOPIC_CHAT], TomApp));
			}}
			i18n={snapshot?.config.i18n ?? DEFAULT_I18N}
			theme={themeOf(snapshot)}
			missingFrom={
				snapshot === null || snapshot.topics.some(({ id }) => id === entry.data.topicId)
					? undefined
					: snapshot.config.storage.libraryDir
			}
		/>
	);
}

export function registerStudyEntryRenderers(self: FacetSelf): void {
	entryRenderer(self, StudyProposalEntry, StudyProposalEntryCard);
	entryRenderer(self, LearnerUpdateEntry, LearnerUpdateEntryCard);
	entryRenderer(self, PracticeOpenEntry, PracticeOpenEntryCard);
	entryRenderer(self, TopicContinuationEntry, TopicContinuationEntryCard);
}

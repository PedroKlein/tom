import type { TomConfig } from "../config/index.ts";
import type { Instrument, PracticeLogEntry } from "../domain/index.ts";
import {
	type EvidenceRef,
	type FileDiff,
	type LearnerGoal,
	type LearnerProfileFields,
	LearnerStore,
	type LearnerUpdate,
	type LearnerUpdateChange,
	type RenderBlock,
	type StudyFile,
	type StudyItem,
	type StudyKind,
	StudyStateError,
	StudyStore,
	StudyValidationError,
	type Topic,
	TopicStore,
} from "../library/index.ts";
import { sanitizeSlug, TomLibraryStore } from "../store/index.ts";
import { assertStudyIntent } from "./study-guard.ts";

export interface DeskScope {
	readonly config: TomConfig;
	readonly agentRef: string;
	readonly now?: () => string;
}

export interface NewSource {
	readonly url: string;
	readonly note: string;
	readonly accessedAt: string;
}

export interface ProposeInput {
	readonly topicId: string;
	readonly kind: StudyKind;
	readonly title: string;
	readonly files: readonly StudyFile[];
	readonly blocks: readonly RenderBlock[];
	readonly request: string;
	readonly requestRef?: string;
	readonly instrumentIds?: readonly string[];
	readonly skillIds?: readonly string[];
	readonly evidenceRefs?: readonly EvidenceRef[];
	readonly sourceIds?: readonly string[];
	readonly newSources?: readonly NewSource[];
	readonly uncertainty?: string;
}

export interface UpdateInput {
	readonly id: string;
	readonly expectedAcceptedRevision: string | null;
	readonly files: readonly StudyFile[];
	readonly blocks: readonly RenderBlock[];
	readonly reason: string;
	readonly evidenceRefs?: readonly EvidenceRef[];
	readonly sourceIds?: readonly string[];
	readonly newSources?: readonly NewSource[];
	readonly uncertainty?: string;
}

export interface LearnerUpdateInput {
	readonly instrument?: { readonly name: string; readonly family: Instrument["family"]; readonly tuning?: string };
	readonly profile?: LearnerProfileFields;
	readonly goals?: readonly LearnerGoal[];
	readonly expectedRevision: number;
	readonly reason: string;
	readonly evidenceRefs?: readonly EvidenceRef[];
}

export interface PracticeInput {
	readonly runId: string;
	readonly instrumentId: string;
	readonly startedAt: string;
	readonly durationMin: number;
	readonly source: string;
	readonly studyId?: string;
	readonly revisionId?: string;
	readonly reps?: number;
	readonly cleanBpms?: readonly number[];
	readonly failedBpms?: readonly number[];
	readonly checkPassed?: boolean;
	readonly notes?: string;
}

export const PRACTICE_TARGETS = ["guitar-stage", "piano-stage", "vocal-stage", "rhythm-lab"] as const;
export type PracticeTarget = (typeof PRACTICE_TARGETS)[number];

export interface OpenPracticeInput {
	readonly studyId: string;
	readonly revision: string;
	readonly instrumentId: string;
	readonly target: PracticeTarget;
}

export interface ContextInput {
	readonly instrumentIds?: readonly string[];
	readonly topicId?: string;
	readonly from?: string;
	readonly to?: string;
}

const DAY_MS = 86_400_000;
const CONTEXT_DAYS = 30;

const TARGET_FAMILIES: Readonly<Record<PracticeTarget, readonly Instrument["family"][] | undefined>> = {
	"guitar-stage": ["guitar", "bass", "strings"],
	"piano-stage": ["piano"],
	"vocal-stage": ["vocal"],
	"rhythm-lab": undefined,
};

const TARGET_KINDS: Readonly<Record<PracticeTarget, readonly StudyKind[]>> = {
	"guitar-stage": ["technique", "vocabulary", "genre", "probe"],
	"piano-stage": ["technique", "vocabulary", "genre", "probe"],
	"vocal-stage": ["technique", "vocabulary", "genre", "probe"],
	"rhythm-lab": ["rhythm"],
};

function invalid(message: string): never {
	throw new StudyValidationError(message);
}

function stores(scope: DeskScope) {
	const dir = scope.config.storage.libraryDir;
	const now = scope.now;

	return {
		library: new TomLibraryStore(dir),
		studies: new StudyStore(dir, now !== undefined ? { now } : undefined),
		topics: new TopicStore(dir, now !== undefined ? { now } : undefined),
		learner: new LearnerStore(dir, now !== undefined ? { now } : undefined),
	};
}

async function compositionTitles(library: TomLibraryStore): Promise<string[]> {
	return (await library.listCompositions()).flatMap((composition) => [composition.title, composition.id]);
}

function filesGuard(files: readonly StudyFile[]): void {
	assertStudyIntent({
		texts: files.map((file) => ({
			field: file.name,
			text: file.name.endsWith(".html") ? file.content.replace(/<[^>]*>/g, " ") : file.content,
		})),
		compositionTitles: [],
	});
}

async function guard(
	library: TomLibraryStore,
	texts: readonly { readonly field: string; readonly text: string | undefined }[],
): Promise<void> {
	assertStudyIntent({
		texts: texts.flatMap(({ field, text }) => (text === undefined ? [] : [{ field, text }])),
		compositionTitles: await compositionTitles(library),
	});
}

async function assertInstruments(library: TomLibraryStore, ids: readonly string[]): Promise<void> {
	for (const id of ids) {
		if ((await library.getInstrument(id)) === undefined) {
			invalid(`instrument "${id}" is not in the library; read the context for the person's instruments`);
		}
	}
}

async function assertEvidence(s: ReturnType<typeof stores>, refs: readonly EvidenceRef[]): Promise<void> {
	if (refs.length === 0) {
		return;
	}

	const [practice, probes, skills, goals] = await Promise.all([
		s.library.listPracticeLogs(),
		s.learner.listProbeResults(),
		s.learner.readSkills(),
		s.learner.readGoals(),
	]);

	for (const ref of refs) {
		const label = `evidence ${ref.kind} "${ref.id}"`;

		switch (ref.kind) {
			case "practice": {
				const entry = practice.find((item) => item.id === ref.id);

				if (entry === undefined) {
					invalid(`${label} is not in the practice log`);
				}

				if (ref.source === "measured" && entry.source !== "measured") {
					invalid(`${label} was not measured by Tom; cite it as ${entry.source ?? "human-reported"}`);
				}

				break;
			}

			case "probe": {
				const result = probes.find((item) => item.id === ref.id);

				if (result === undefined) {
					invalid(`${label} is not among the probe results`);
				}

				if (ref.source === "measured" && result.evaluation.grader !== "app") {
					invalid(`${label} was not graded by the app; it is not a measurement`);
				}

				break;
			}

			case "skill":
				if (!skills.skills.some((skill) => skill.id === ref.id)) {
					invalid(`${label} is not in learner/skills.json`);
				}

				break;
			case "goal":
				if (!goals.goals.some((goal) => goal.id === ref.id)) {
					invalid(`${label} is not among the person's goals`);
				}

				break;
			case "study":
				if ((await s.studies.getStudy(ref.id)) === undefined) {
					invalid(`${label} does not exist`);
				}

				break;
			case "song":
				if ((await s.library.getSong(ref.id)) === undefined) {
					invalid(`${label} is not in the repertoire`);
				}

				break;
			case "profile":
				break;
		}
	}
}

async function resolveSources(
	s: ReturnType<typeof stores>,
	topicId: string,
	sourceIds: readonly string[],
	newSources: readonly NewSource[],
	uncertainty: string | undefined,
): Promise<string[]> {
	const added = newSources.length > 0 ? await s.topics.addSources(topicId, newSources) : [];
	const known = new Set((await s.topics.listSources(topicId)).map((source) => source.id));

	for (const id of sourceIds) {
		if (!known.has(id)) {
			invalid(`source "${id}" is not among the topic's sources`);
		}
	}

	const ids = [...new Set([...sourceIds, ...added.map((source) => source.id)])];

	if (ids.length === 0 && (uncertainty === undefined || uncertainty.trim().length === 0)) {
		invalid("cite at least one source or say what is uncertain (uncertainty): a style claim needs one or the other");
	}

	return ids;
}

function assertTopicSession(topic: Topic, scope: DeskScope): void {
	if (topic.sessionId !== undefined && topic.sessionId !== scope.agentRef) {
		throw new StudyStateError(
			`topic "${topic.id}" continues in its own session; its proposals are made there, so end this turn here`,
		);
	}
}

async function topicOf(s: ReturnType<typeof stores>, studyId: string): Promise<Topic | undefined> {
	return (await s.topics.listTopics()).find((topic) => topic.studyIds.includes(studyId));
}

export async function readContext(scope: DeskScope, input: ContextInput): Promise<Record<string, unknown>> {
	const s = stores(scope);
	const now = scope.now?.() ?? new Date().toISOString();
	const to = input.to ?? now;
	const from = input.from ?? new Date(Date.parse(to) - CONTEXT_DAYS * DAY_MS).toISOString();

	const wanted =
		input.instrumentIds !== undefined && input.instrumentIds.length > 0 ? new Set(input.instrumentIds) : undefined;

	const forInstrument = (ids: readonly string[]): boolean =>
		wanted === undefined || ids.length === 0 || ids.some((id) => wanted.has(id));

	const [instruments, songs, practice, profile, goals, skills, probes, listing, updates] = await Promise.all([
		s.library.listInstruments(),
		s.library.listSongs(),
		s.library.listPracticeLogs({ from, to }),
		s.learner.readProfile(),
		s.learner.readGoals(),
		s.learner.readSkills(),
		s.learner.listProbeResults(),
		s.studies.listStudies({ includeDropped: true }),
		s.learner.listUpdates(),
	]);

	let topic: Record<string, unknown> | undefined;

	if (input.topicId !== undefined) {
		const found = await s.topics.getTopic(input.topicId);

		if (found === undefined) {
			throw new StudyStateError(`topic "${input.topicId}" does not exist`);
		}

		const items = [];

		for (const id of found.studyIds) {
			const item = listing.items.find((entry) => entry.id === id);

			if (item === undefined) {
				continue;
			}

			const shown = item.acceptedRevision ?? item.pendingRevision;

			items.push({
				...summary(item),
				...(shown !== undefined ? { files: (await s.studies.readRevision(item.id, shown)).files } : {}),
			});
		}

		topic = { ...found, sources: await s.topics.listSources(found.id), items };
	}

	return {
		at: now,
		range: { from, to },
		i18n: scope.config.i18n,
		enabledModules: Object.entries(scope.config.modules)
			.filter(([, on]) => on === true)
			.map(([name]) => name),
		instruments: instruments
			.filter((instrument) => wanted === undefined || wanted.has(instrument.id))
			.map(({ id, name, family, tuning }) => ({ id, name, family, ...(tuning !== undefined ? { tuning } : {}) })),
		profile,
		goals,
		heldSkills: {
			revision: skills.revision,
			skills: skills.skills.filter((skill) => skill.status === "held"),
		},
		practice: practice.filter((entry) => wanted === undefined || wanted.has(entry.instrumentId)),
		probes: probes.filter((result) => result.date >= from && result.date <= to),
		repertoire: songs
			.filter((song) => forInstrument(song.instrumentIds))
			.map(
				({
					id,
					title,
					artist,
					state,
					key,
					bpmCurrent,
					bpmTarget,
					lastPracticedAt,
					sourceUrl,
					sections,
					media,
				}) => ({
					id,
					title,
					artist,
					state,
					key,
					...(bpmCurrent !== undefined ? { bpmCurrent } : {}),
					...(bpmTarget !== undefined ? { bpmTarget } : {}),
					...(lastPracticedAt !== undefined ? { lastPracticedAt } : {}),
					...(media !== undefined
						? {
								recording: {
									...(sourceUrl !== undefined ? { sourceUrl } : {}),
									...media,
									sections: sections.map(({ label, startSec, endSec, startBar, endBar }) => ({
										label,
										startSec,
										endSec,
										...(startBar !== undefined ? { startBar } : {}),
										...(endBar !== undefined ? { endBar } : {}),
									})),
								},
							}
						: {}),
				}),
			),
		...(topic !== undefined ? { topic } : {}),
		acceptedItems: listing.items
			.filter((item) => item.status === "accepted" && forInstrument(item.instrumentIds))
			.map(summary),
		pendingItems: listing.items.filter((item) => item.status === "proposed").map(summary),
		droppedItems: listing.items
			.filter((item) => item.status === "dropped")
			.map(({ id, kind, title }) => ({ id, kind, title })),
		pendingLearnerUpdates: updates.filter((update) => update.state === "proposed"),
		notes: [
			"Unknown ability stays unknown until observed: ask for a short probe when there is no baseline.",
			"Dropped items were declined by the person: do not propose the same thing again.",
			"A song with a recording was learned from a recording the person chose: its audio, video and stems are local files to read, with beat-grid.json (beat_this's beats and downbeats) or, for older songs, beats.json (allin1's beats, downbeats and sections). Its key and tuning are estimates from the draft's notes (key ? without a draft; media.tuningUncertain when the tuning is only assumed); transcriptionUnavailable says why no transcription exists. Never download media yourself.",
		],
	};
}

function summary(item: StudyItem): Record<string, unknown> {
	return {
		id: item.id,
		kind: item.kind,
		title: item.title,
		status: item.status,
		instrumentIds: item.instrumentIds,
		...(item.acceptedRevision !== undefined ? { acceptedRevision: item.acceptedRevision } : {}),
		...(item.pendingRevision !== undefined ? { pendingRevision: item.pendingRevision } : {}),
		revisions: item.revisions.map(({ id, state, createdAt, creator, reason }) => ({
			id,
			state,
			createdAt,
			creator,
			...(reason !== undefined ? { reason } : {}),
		})),
		updatedAt: item.updatedAt,
	};
}

export async function createTopic(
	scope: DeskScope,
	input: { readonly title: string; readonly request: string; readonly instrumentIds?: readonly string[] },
): Promise<Topic> {
	const s = stores(scope);

	await guard(s.library, [
		{ field: "title", text: input.title },
		{ field: "request", text: input.request },
	]);

	await assertInstruments(s.library, input.instrumentIds ?? []);

	return s.topics.createTopic({
		title: input.title,
		request: input.request,
		instrumentIds: input.instrumentIds ?? [],
		sessionId: scope.agentRef,
	});
}

export async function proposeStudy(scope: DeskScope, input: ProposeInput): Promise<StudyItem> {
	const s = stores(scope);
	const topic = await s.topics.getTopic(input.topicId);

	if (topic === undefined) {
		invalid(`topic "${input.topicId}" does not exist; make it with tom_create_topic first`);
	}

	assertTopicSession(topic, scope);

	await guard(s.library, [
		{ field: "title", text: input.title },
		{ field: "request", text: input.request },
		{ field: "uncertainty", text: input.uncertainty },
	]);

	filesGuard(input.files);

	await assertInstruments(s.library, input.instrumentIds ?? []);
	await assertEvidence(s, input.evidenceRefs ?? []);

	const sourceIds = await resolveSources(
		s,
		topic.id,
		input.sourceIds ?? [],
		input.newSources ?? [],
		input.uncertainty,
	);

	const item = await s.studies.proposeStudy({
		kind: input.kind,
		title: input.title,
		instrumentIds: input.instrumentIds ?? topic.instrumentIds,
		skillIds: input.skillIds ?? [],
		origin: {
			request: input.request,
			...(input.requestRef !== undefined ? { requestRef: input.requestRef } : {}),
			sessionId: scope.agentRef,
		},
		agentRef: scope.agentRef,
		files: input.files,
		blocks: input.blocks,
		sourceIds,
		evidenceRefs: input.evidenceRefs ?? [],
		...(input.uncertainty !== undefined ? { uncertainty: input.uncertainty } : {}),
	});

	await s.topics.addStudy(topic.id, item.id);

	return item;
}

export async function updateStudy(
	scope: DeskScope,
	input: UpdateInput,
): Promise<{ readonly item: StudyItem; readonly diff: readonly FileDiff[] }> {
	const s = stores(scope);
	const topic = await topicOf(s, input.id);

	if (topic === undefined) {
		invalid(`study "${input.id}" belongs to no topic`);
	}

	assertTopicSession(topic, scope);

	await guard(s.library, [
		{ field: "reason", text: input.reason },
		{ field: "uncertainty", text: input.uncertainty },
	]);

	filesGuard(input.files);

	await assertEvidence(s, input.evidenceRefs ?? []);

	const sourceIds = await resolveSources(
		s,
		topic.id,
		input.sourceIds ?? [],
		input.newSources ?? [],
		input.uncertainty,
	);

	const item = await s.studies.reviseStudy({
		id: input.id,
		expectedAcceptedRevision: input.expectedAcceptedRevision,
		agentRef: scope.agentRef,
		reason: input.reason,
		files: input.files,
		blocks: input.blocks,
		sourceIds,
		evidenceRefs: input.evidenceRefs ?? [],
		...(input.uncertainty !== undefined ? { uncertainty: input.uncertainty } : {}),
	});

	const pending = item.pendingRevision ?? "";

	return { item, diff: await s.studies.diffRevisions(item.id, item.acceptedRevision, pending) };
}

export async function proposeLearnerUpdate(scope: DeskScope, input: LearnerUpdateInput): Promise<LearnerUpdate> {
	const s = stores(scope);

	if ([input.profile, input.goals, input.instrument].filter((part) => part !== undefined).length !== 1) {
		invalid("give one of instrument, profile or goals: call tom_propose_learner_update once for each change");
	}

	await guard(s.library, [
		{ field: "reason", text: input.reason },
		...(input.goals ?? []).map((goal) => ({ field: `goal ${goal.id}`, text: goal.text })),
		{ field: "instrument", text: input.instrument?.name },
	]);

	await assertEvidence(s, input.evidenceRefs ?? []);

	let change: LearnerUpdateChange;

	if (input.instrument !== undefined) {
		change = {
			target: "instrument",
			instrument: { ...input.instrument, id: sanitizeSlug(input.instrument.name).slice(0, 80) },
		};
	} else if (input.profile !== undefined) {
		change = { target: "profile", profile: input.profile };
	} else {
		change = { target: "goals", goals: input.goals ?? [] };
	}

	return s.learner.proposeUpdate({
		change,
		expectedRevision: input.expectedRevision,
		reason: input.reason,
		evidenceRefs: input.evidenceRefs ?? [],
		agentRef: scope.agentRef,
	});
}

export async function recordPractice(
	scope: DeskScope,
	input: PracticeInput,
): Promise<{ readonly entry: PracticeLogEntry; readonly duplicate: boolean }> {
	const s = stores(scope);

	if (input.source !== "human-reported") {
		invalid(
			'only practice the person told you about can be recorded here (source "human-reported"); Tom\'s practice screens record measured results themselves',
		);
	}

	await assertInstruments(s.library, [input.instrumentId]);
	const id = `run-${sanitizeSlug(scope.agentRef).slice(0, 40)}-${sanitizeSlug(input.runId).slice(0, 80)}`;
	const existing = (await s.library.listPracticeLogs()).find((entry) => entry.id === id);

	if (existing !== undefined) {
		if (existing.date !== input.startedAt || existing.durationMin !== input.durationMin) {
			invalid(`run id "${input.runId}" was already used for another practice run; choose a new run id`);
		}

		return { entry: existing, duplicate: true };
	}

	let label = "Practice";

	if (input.studyId !== undefined) {
		const item = await s.studies.getStudy(input.studyId);

		if (item?.acceptedRevision === undefined) {
			invalid(`study "${input.studyId}" has no accepted revision to practise`);
		}

		if (input.revisionId !== item.acceptedRevision) {
			invalid(`practice is recorded against the accepted revision ${item.acceptedRevision}`);
		}

		label = item.title;
	}

	if (Date.parse(input.startedAt) > Date.now() + 60_000) {
		invalid("practice cannot start in the future");
	}

	const bpms = [...(input.cleanBpms ?? [])];

	const entry = await s.library.appendPracticeLog({
		id,
		date: input.startedAt,
		durationMin: input.durationMin,
		instrumentId: input.instrumentId,
		blocks: [
			{
				kind: input.studyId !== undefined ? "study" : "free",
				...(input.studyId !== undefined ? { itemId: input.studyId } : {}),
				...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
				label,
				durationMin: input.durationMin,
				...(bpms.length > 0 ? { bpmAchieved: Math.max(...bpms), cleanBpms: bpms } : {}),
				...(input.failedBpms !== undefined && input.failedBpms.length > 0
					? { failedBpms: [...input.failedBpms] }
					: {}),
				...(input.reps !== undefined ? { reps: input.reps } : {}),
				...(input.checkPassed !== undefined ? { checkPassed: input.checkPassed } : {}),
				...(input.notes !== undefined ? { notes: input.notes } : {}),
			},
		],
		endedOnEnjoyablePiece: false,
		source: "human-reported",
	});

	return { entry, duplicate: false };
}

export async function openPractice(
	scope: DeskScope,
	input: OpenPracticeInput,
): Promise<{ readonly item: StudyItem; readonly instrument: Instrument }> {
	const s = stores(scope);
	const item = await s.studies.getStudy(input.studyId);

	if (item?.acceptedRevision === undefined) {
		invalid(`study "${input.studyId}" has no accepted revision; only accepted material opens for practice`);
	}

	if (item.acceptedRevision !== input.revision) {
		invalid(`study "${item.id}" is accepted at ${item.acceptedRevision}, not ${input.revision}`);
	}

	if (!TARGET_KINDS[input.target].includes(item.kind)) {
		invalid(`a ${item.kind} study does not open in ${input.target}`);
	}

	const instrument = await s.library.getInstrument(input.instrumentId);

	if (instrument === undefined) {
		invalid(`instrument "${input.instrumentId}" is not in the library`);
	}

	const families = TARGET_FAMILIES[input.target];

	if (families !== undefined && !families.includes(instrument.family)) {
		invalid(`${instrument.name} (${instrument.family}) does not fit ${input.target}`);
	}

	if (item.instrumentIds.length > 0 && !item.instrumentIds.includes(instrument.id)) {
		invalid(`study "${item.id}" is for ${item.instrumentIds.join(", ")}, not ${instrument.id}`);
	}

	return { item, instrument };
}

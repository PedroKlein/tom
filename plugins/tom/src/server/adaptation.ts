import { join } from "node:path";
import { type Ctx, forbidden, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { TomConfig } from "../config/index.ts";
import { type Drill, type PracticeLogEntry, parseDrill } from "../domain/index.ts";
import { adaptTempoLadder } from "../drills/index.ts";
import { getWeeklyKeyForDate } from "../learnharness/index.ts";
import {
	LearnerStore,
	StudyConflictError,
	type StudyItem,
	StudyStateError,
	StudyStore,
	StudyValidationError,
	TopicStore,
} from "../library/index.ts";
import { readJsonIfExists, sanitizeSlug, writeJsonAtomic } from "../store/fs-utils.ts";
import { TomLibraryStore } from "../store/library-store.ts";

const ADAPT_REF = "tom-adaptation";
const PLAN_REF = "tom-weekly-plan";
const CLEAN_POCKET_PERCENT = 80;
const PLANNED_KINDS: ReadonlySet<string> = new Set(["rhythm", "technique", "ear", "vocabulary", "probe", "genre"]);

export interface PracticeRunInput {
	readonly runId: string;
	readonly studyId: string;
	readonly revision: string;
	readonly startedAt: string;
	readonly durationMin: number;
	readonly bpm: number;
	readonly clean?: boolean;
	readonly reps?: number;
	readonly take?: { readonly meanOffsetMs: number; readonly pocketPercent: number; readonly hits: number };
	readonly notes?: string;
}

export interface PracticeRunResult {
	readonly entryId: string;
	readonly duplicate: boolean;
	readonly proposed?: { readonly studyId: string; readonly revision: string };
}

interface RoutinesFile {
	readonly weeklyPlan: boolean;
	readonly by?: string;
	readonly at?: string;
}

function routinesPath(libraryDir: string): string {
	return join(new LearnerStore(libraryDir).rootDir, "learner", "routines.json");
}

export async function readRoutines(libraryDir: string): Promise<RoutinesFile> {
	const raw = (await readJsonIfExists(routinesPath(libraryDir))) as Partial<RoutinesFile> | undefined;

	return { weeklyPlan: raw?.weeklyPlan === true };
}

function ladderEvidence(
	entries: readonly PracticeLogEntry[],
	studyId: string,
	revision: string,
): { readonly cleanBpms: number[]; readonly failedBpms: number[]; readonly ids: string[] } {
	const cleanBpms: number[] = [];
	const failedBpms: number[] = [];
	const ids: string[] = [];

	for (const entry of entries) {
		for (const block of entry.blocks) {
			if (block.itemId === studyId && block.revisionId === revision) {
				cleanBpms.push(...(block.cleanBpms ?? []));
				failedBpms.push(...(block.failedBpms ?? []));
				ids.push(entry.id);
			}
		}
	}

	return { cleanBpms, failedBpms, ids: [...new Set(ids)] };
}

function describeEvidence(clean: readonly number[], failed: readonly number[]): string {
	const unique = (values: readonly number[]): string =>
		[...new Set(values)]
			.sort((a, b) => a - b)
			.map(String)
			.join(", ");

	const parts = [];

	if (clean.length > 0) {
		parts.push(`clean at ${unique(clean)} BPM`);
	}

	if (failed.length > 0) {
		parts.push(`not clean at ${unique(failed)} BPM`);
	}

	return parts.join("; ");
}

async function proposeLadder(
	studies: StudyStore,
	item: StudyItem,
	entries: readonly PracticeLogEntry[],
	latest: PracticeLogEntry,
): Promise<{ readonly studyId: string; readonly revision: string } | undefined> {
	if (item.kind !== "technique" || item.acceptedRevision === undefined || item.pendingRevision !== undefined) {
		return undefined;
	}

	const content = await studies.readRevision(item.id, item.acceptedRevision);
	const file = content.files.find((entry) => entry.name === "drill.json");

	if (file === undefined) {
		return undefined;
	}

	const drill: Drill = parseDrill(JSON.parse(file.content));
	const evidence = ladderEvidence(entries, item.id, item.acceptedRevision);
	const ladder = drill.tempoLadder === undefined ? undefined : adaptTempoLadder(drill.tempoLadder, evidence);

	if (drill.tempoLadder === undefined || ladder === undefined) {
		return undefined;
	}

	const revised = { ...drill, tempoLadder: ladder };
	const before = drill.tempoLadder;

	const proposal = await studies.reviseStudy({
		id: item.id,
		expectedAcceptedRevision: item.acceptedRevision,
		agentRef: ADAPT_REF,
		reason:
			`From your logged practice (${describeEvidence(evidence.cleanBpms, evidence.failedBpms)}): ` +
			`the ladder starts at ${String(ladder.startBpm)} instead of ${String(before.startBpm)} BPM` +
			(ladder.stepBpm === before.stepBpm
				? "."
				: ` and steps by ${String(ladder.stepBpm)} instead of ${String(before.stepBpm)} BPM near your edge.`),
		files: content.files.map((entry) =>
			entry.name === "drill.json" ? { ...entry, content: `${JSON.stringify(revised, null, "\t")}\n` } : entry,
		),
		blocks: content.revision.blocks,
		sourceIds: content.revision.sourceIds,
		evidenceRefs: evidence.ids.map((id) => ({
			kind: "practice" as const,
			id,
			source: id === latest.id && latest.source === "measured" ? ("measured" as const) : ("human-reported" as const),
			...(id === latest.id ? { at: latest.date } : {}),
		})),
	});

	return proposal.pendingRevision === undefined ? undefined : { studyId: item.id, revision: proposal.pendingRevision };
}

export async function logPracticeRun(
	config: TomConfig,
	input: PracticeRunInput,
	now: Date,
): Promise<PracticeRunResult> {
	const root = config.storage.libraryDir;
	const library = new TomLibraryStore(root);
	const studies = new StudyStore(root);
	const item = await studies.getStudy(input.studyId);

	if (item?.acceptedRevision !== input.revision) {
		throw new StudyStateError(`practice is logged against the accepted revision of "${input.studyId}"`);
	}

	if (Date.parse(input.startedAt) > now.getTime() + 60_000) {
		throw new StudyValidationError("practice cannot start in the future");
	}

	const instruments = await library.listInstruments();

	const instrument =
		instruments.find((entry) => item.instrumentIds.includes(entry.id)) ??
		(item.instrumentIds.length === 0 ? instruments[0] : undefined);

	if (instrument === undefined) {
		throw new StudyValidationError("add the instrument you practised on in Settings before logging practice");
	}

	const id = `run-app-${sanitizeSlug(input.runId).slice(0, 80)}`;
	const existing = (await library.listPracticeLogs()).find((entry) => entry.id === id);

	if (existing !== undefined) {
		return { entryId: id, duplicate: true };
	}

	const clean = input.take === undefined ? input.clean === true : input.take.pocketPercent >= CLEAN_POCKET_PERCENT;

	const entry = await library.appendPracticeLog({
		id,
		date: input.startedAt,
		durationMin: input.durationMin,
		instrumentId: instrument.id,
		blocks: [
			{
				kind: "study",
				itemId: item.id,
				revisionId: input.revision,
				label: item.title,
				durationMin: input.durationMin,
				...(clean ? { bpmAchieved: input.bpm, cleanBpms: [input.bpm] } : { failedBpms: [input.bpm] }),
				...(input.reps !== undefined ? { reps: input.reps } : {}),
				...(input.take !== undefined ? { meanOffsetMs: input.take.meanOffsetMs } : {}),
				...(input.notes !== undefined ? { notes: input.notes } : {}),
			},
		],
		endedOnEnjoyablePiece: false,
		source: input.take === undefined ? "human-reported" : "measured",
	});

	const proposed = await proposeLadder(studies, item, await library.listPracticeLogs(), entry);

	return { entryId: entry.id, duplicate: false, ...(proposed !== undefined ? { proposed } : {}) };
}

function weekId(now: Date): string {
	const day = (now.getUTCDay() + 6) % 7;
	const thursday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day + 3));
	const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));

	const week =
		1 +
		Math.round(((thursday.getTime() - yearStart.getTime()) / 86_400_000 - 3 + ((yearStart.getUTCDay() + 6) % 7)) / 7);

	return `${String(thursday.getUTCFullYear())}-w${String(week).padStart(2, "0")}`;
}

export async function proposeWeeklyPlan(
	config: TomConfig,
	now: Date,
): Promise<{ readonly studyId: string; readonly revision: string } | undefined> {
	const root = config.storage.libraryDir;
	const studies = new StudyStore(root);
	const id = `weekly-plan-${weekId(now)}`;

	if ((await studies.getStudy(id)) !== undefined) {
		return undefined;
	}

	const [{ items }, practice, probes, topics] = await Promise.all([
		studies.listStudies(),
		new TomLibraryStore(root).listPracticeLogs(),
		new LearnerStore(root).listProbeResults(),
		new TopicStore(root).listTopics(),
	]);

	const lastPractised = new Map<string, string>();

	for (const entry of practice) {
		for (const block of entry.blocks) {
			if (block.itemId !== undefined && (lastPractised.get(block.itemId) ?? "") < entry.date) {
				lastPractised.set(block.itemId, entry.date);
			}
		}
	}

	const missed = new Set(
		probes
			.filter((result) => (result.override?.evaluation ?? result.evaluation).passed === false)
			.map((result) => result.studyId),
	);

	const candidates = items
		.filter((item) => item.status === "accepted" && PLANNED_KINDS.has(item.kind))
		.map((item) => ({ item, last: lastPractised.get(item.id), missed: missed.has(item.id) }))
		.sort(
			(a, b) =>
				Number(b.missed) - Number(a.missed) ||
				(a.last ?? "").localeCompare(b.last ?? "") ||
				a.item.title.localeCompare(b.item.title),
		)
		.slice(0, 5);

	if (candidates.length === 0) {
		return undefined;
	}

	const steps = candidates.map(({ item, last, missed: wasMissed }) => {
		let note = "not practised yet";

		if (wasMissed) {
			note = "your last answer to this check was wrong";
		} else if (last !== undefined) {
			note = `last practised ${last.slice(0, 10)}`;
		}

		return { studyId: item.id, note };
	});

	const key = getWeeklyKeyForDate(now);

	const proposal = await studies.proposeStudy({
		id,
		kind: "plan",
		title: `This week's plan (${weekId(now)})`,
		files: [{ name: "plan.json", content: `${JSON.stringify({ steps }, null, "\t")}\n` }],
		blocks: candidates.map(({ item }) => ({
			type: "link",
			title: item.title,
			entity: { collection: "studies", id: item.id },
		})),
		origin: { request: `Weekly plan for ${weekId(now)} from your accepted items and practice log` },
		agentRef: PLAN_REF,
		reason: `Ordered by missed checks first, then what you practised least recently. Key of the week: ${key.key}.`,
	});

	const topic = topics.find((entry) => candidates.some(({ item }) => entry.studyIds.includes(item.id)));

	if (topic !== undefined) {
		await new TopicStore(root).addStudy(topic.id, proposal.id);
	}

	return { studyId: proposal.id, revision: proposal.pendingRevision ?? "rev-1" };
}

function personOf(ctx: Ctx<PiRoamPrincipal>): string {
	if (ctx.principal?.kind !== "person") {
		throw forbidden("Tom: practice is logged and routines are switched by the person");
	}

	return ctx.principal.person;
}

async function asArgs<T>(fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (error) {
		if (
			error instanceof StudyStateError ||
			error instanceof StudyValidationError ||
			error instanceof StudyConflictError
		) {
			throw invalid("args", error.message);
		}

		throw error;
	}
}

interface AdaptationRpc {
	readonly logPracticeRun: (input: PracticeRunInput, ctx: Ctx<PiRoamPrincipal>) => Promise<PracticeRunResult>;
	readonly proposeWeeklyPlan: (
		input: unknown,
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<{ readonly studyId?: string; readonly revision?: string }>;
	readonly readRoutines: (input: unknown, ctx: Ctx<PiRoamPrincipal>) => Promise<{ readonly weeklyPlan: boolean }>;
	readonly setRoutines: (
		input: { readonly weeklyPlan: boolean },
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<{ readonly weeklyPlan: boolean }>;
}

export function adaptationRpc(
	config: () => TomConfig,
	refresh: (ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
): AdaptationRpc {
	return {
		logPracticeRun: async (input, ctx) => {
			personOf(ctx);
			const result = await asArgs(async () => logPracticeRun(config(), input, new Date()));
			await refresh(ctx);

			return result;
		},
		proposeWeeklyPlan: async (_input, ctx) => {
			personOf(ctx);
			const result = await asArgs(async () => proposeWeeklyPlan(config(), new Date()));
			await refresh(ctx);

			return result ?? {};
		},
		readRoutines: async (_input, ctx) => {
			personOf(ctx);

			return readRoutines(config().storage.libraryDir);
		},
		setRoutines: async ({ weeklyPlan }, ctx) => {
			const by = personOf(ctx);
			const root = config().storage.libraryDir;
			await writeJsonAtomic(routinesPath(root), { weeklyPlan, by, at: new Date().toISOString() });

			if (weeklyPlan) {
				await asArgs(async () => proposeWeeklyPlan(config(), new Date()));
				await refresh(ctx);
			}

			return { weeklyPlan };
		},
	};
}

export async function runScheduledRoutines(config: TomConfig, now: Date): Promise<void> {
	if ((await readRoutines(config.storage.libraryDir)).weeklyPlan) {
		await proposeWeeklyPlan(config, now);
	}
}

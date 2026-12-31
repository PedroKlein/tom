import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { type Ctx, forbidden, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { LibraryIndex, StudySpaceItem, TopicSpace } from "../../contract.ts";
import {
	LearnerStore,
	MAIN_PAYLOAD_FILE,
	type ProbeResult,
	type StudyFile,
	type StudyItem,
	type StudyRevision,
	StudyStateError,
	StudyStore,
	StudyValidationError,
	TopicStore,
} from "../library/index.ts";
import { isEnoent } from "../store/fs-utils.ts";
import { TomLibraryStore } from "../store/library-store.ts";

type StudyRevisionView = NonNullable<StudySpaceItem["accepted"]>;
type StudyCheckResult = TopicSpace["checks"][number];
type LibraryStudyRow = LibraryIndex["studies"][number];

export interface StudyCheckAnswer {
	readonly studyId: string;
	readonly revision: string;
	readonly response: string;
	readonly choiceIndex?: number;
	readonly passed?: boolean;
}

function revisionOf(item: StudyItem, id: string | undefined): StudyRevision | undefined {
	return id === undefined ? undefined : item.revisions.find((rev) => rev.id === id);
}

function editedByPerson(item: StudyItem): boolean {
	return item.creator.kind === "agent" && revisionOf(item, item.acceptedRevision)?.creator.kind === "human";
}

function withoutAnswer(kind: StudyItem["kind"], file: StudyFile): StudyFile {
	if (kind !== "probe" || file.name !== MAIN_PAYLOAD_FILE.probe) {
		return file;
	}

	const { answerIndex: _hidden, ...probe } = JSON.parse(file.content) as Record<string, unknown>;

	return { name: file.name, content: JSON.stringify(probe) };
}

async function acceptedView(store: StudyStore, item: StudyItem): Promise<StudyRevisionView | undefined> {
	if (item.acceptedRevision === undefined) {
		return undefined;
	}

	const { revision, files, changedFiles } = await store.readRevision(item.id, item.acceptedRevision);

	return {
		id: revision.id,
		creator: revision.creator.kind,
		createdAt: revision.createdAt,
		files: files.map((file) => withoutAnswer(item.kind, file)),
		blocks: revision.blocks.map(({ controls, entity, ...block }) => ({
			...block,
			...(entity !== undefined ? { entity: { ...entity } } : {}),
			...(controls !== undefined ? { controls: [...controls] } : {}),
		})),
		changedFiles: [...changedFiles],
		...(revision.reason !== undefined ? { reason: revision.reason } : {}),
		...(revision.uncertainty !== undefined ? { uncertainty: revision.uncertainty } : {}),
	};
}

function latestChecks(results: readonly ProbeResult[], studyIds: ReadonlySet<string>): StudyCheckResult[] {
	const latest = new Map<string, ProbeResult>();

	for (const result of results) {
		const known = latest.get(result.studyId);

		if (studyIds.has(result.studyId) && (known === undefined || known.date < result.date)) {
			latest.set(result.studyId, result);
		}
	}

	return [...latest.values()].map((result) => {
		const evaluation = result.override?.evaluation ?? result.evaluation;

		return {
			studyId: result.studyId,
			revisionId: result.revisionId,
			date: result.date,
			...(evaluation.passed !== undefined ? { passed: evaluation.passed } : {}),
		};
	});
}

export async function readTopicSpace(libraryDir: string, topicId: string): Promise<TopicSpace> {
	const topics = new TopicStore(libraryDir);
	const topic = await topics.getTopic(topicId);

	if (topic === undefined) {
		throw new StudyStateError(`topic "${topicId}" does not exist`);
	}

	const store = new StudyStore(libraryDir);
	const learner = new LearnerStore(libraryDir);
	const visuals = new TomLibraryStore(libraryDir);
	const items: StudySpaceItem[] = [];
	const missing: { id: string; message: string }[] = [];

	for (const id of topic.studyIds) {
		try {
			const item = await store.getStudy(id);

			if (item === undefined) {
				missing.push({ id, message: "not found in studies/" });
				continue;
			}

			const pending = revisionOf(item, item.pendingRevision);
			const accepted = await acceptedView(store, item);
			const pinnedVisuals: StudySpaceItem["pinnedVisuals"] = [];

			for (const visualId of await visuals.listVisuals("studies", item.id)) {
				const html = await visuals.readVisual("studies", item.id, visualId);

				if (html !== undefined) {
					pinnedVisuals.push({ id: visualId, html });
				}
			}

			items.push({
				id: item.id,
				kind: item.kind,
				title: item.title,
				status: item.status,
				creator: item.creator.kind,
				editedByPerson: editedByPerson(item),
				revisionCount: item.revisions.length,
				updatedAt: item.updatedAt,
				pinnedVisuals,
				...(accepted !== undefined ? { accepted } : {}),
				...(pending !== undefined
					? {
							pending: {
								id: pending.id,
								creator: pending.creator.kind,
								...(pending.reason !== undefined ? { reason: pending.reason } : {}),
							},
						}
					: {}),
			});
		} catch (error) {
			missing.push({ id, message: error instanceof Error ? error.message : String(error) });
		}
	}

	const [sources, skills, probes] = await Promise.all([
		topics.listSources(topic.id),
		learner.readSkills(),
		learner.listProbeResults(),
	]);

	return {
		topic: {
			id: topic.id,
			title: topic.title,
			request: topic.request,
			createdAt: topic.createdAt,
			instrumentIds: [...topic.instrumentIds],
		},
		sources: sources.map((source) => ({ ...source })),
		items,
		missing,
		heldSkillIds: skills.skills.filter((skill) => skill.status === "held").map((skill) => skill.id),
		checks: latestChecks(probes, new Set(topic.studyIds)),
	};
}

async function learnerFiles(libraryDir: string): Promise<string[]> {
	try {
		const entries = await readdir(join(new LearnerStore(libraryDir).rootDir, "learner"), { withFileTypes: true });

		return entries
			.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
			.filter((name) => !name.startsWith("."))
			.sort((a, b) => a.localeCompare(b));
	} catch (error) {
		if (isEnoent(error)) {
			return [];
		}

		throw error;
	}
}

export async function readLibraryIndex(libraryDir: string): Promise<LibraryIndex> {
	const { items, invalid: unreadable } = await new StudyStore(libraryDir).listStudies({ includeDropped: true });
	const topics = await new TopicStore(libraryDir).listTopics();

	const studies = items.map((item): LibraryStudyRow => {
		const current = revisionOf(item, item.pendingRevision ?? item.acceptedRevision) ?? item.revisions.at(-1);
		const decision = revisionOf(item, item.acceptedRevision)?.decision ?? item.revisions.at(-1)?.decision;

		return {
			id: item.id,
			kind: item.kind,
			title: item.title,
			status: item.status,
			creator: item.creator.kind,
			editedByPerson: editedByPerson(item),
			revisionCount: item.revisions.length,
			...(item.acceptedRevision !== undefined ? { acceptedRevision: item.acceptedRevision } : {}),
			...(item.pendingRevision !== undefined ? { pendingRevision: item.pendingRevision } : {}),
			...(decision !== undefined ? { decidedBy: decision.by, decidedAt: decision.at } : {}),
			files: (current?.files ?? []).map((file) => `${current?.id ?? ""}/${file.name}`),
			topicIds: topics.filter((topic) => topic.studyIds.includes(item.id)).map((topic) => topic.id),
			itemJson: JSON.stringify(item, null, 2),
		};
	});

	return { studies, invalid: unreadable.map((entry) => ({ ...entry })), learnerFiles: await learnerFiles(libraryDir) };
}

export async function answerStudyCheck(
	libraryDir: string,
	input: StudyCheckAnswer,
	now: string,
): Promise<{ readonly passed?: boolean; readonly answerIndex?: number }> {
	const store = new StudyStore(libraryDir);
	const item = await store.getStudy(input.studyId);

	if (item?.acceptedRevision !== input.revision) {
		throw new StudyStateError(`study "${input.studyId}" ${input.revision} is not the accepted revision`);
	}

	let question = item.title;
	let passed = input.passed;
	let answerIndex: number | undefined;

	if (item.kind === "probe") {
		const { files } = await store.readRevision(item.id, input.revision);

		const probe = JSON.parse(files.find((file) => file.name === MAIN_PAYLOAD_FILE.probe)?.content ?? "{}") as {
			readonly task?: string;
			readonly responseKind?: string;
			readonly answerIndex?: number;
		};

		if (probe.responseKind !== "multiple-choice" || input.choiceIndex === undefined) {
			throw new StudyValidationError("only multiple-choice checks are graded in the app; answer open ones in chat");
		}

		question = probe.task ?? question;
		answerIndex = probe.answerIndex;
		passed = input.choiceIndex === probe.answerIndex;
	} else if (item.kind !== "ear" || passed === undefined) {
		throw new StudyValidationError(`a ${item.kind} study has no check the app can grade`);
	}

	await new LearnerStore(libraryDir).appendProbeResult({
		studyId: item.id,
		revisionId: input.revision,
		question,
		response: input.response,
		date: now,
		...(item.instrumentIds[0] !== undefined ? { instrumentId: item.instrumentIds[0] } : {}),
		evaluation: { grader: "app", passed },
	});

	return { passed, ...(answerIndex !== undefined ? { answerIndex } : {}) };
}

async function asPerson<T>(ctx: Ctx<PiRoamPrincipal>, fn: () => Promise<T>): Promise<T> {
	if (ctx.principal?.kind !== "person") {
		throw forbidden("Tom: the study space is for the person whose library it is");
	}

	try {
		return await fn();
	} catch (error) {
		if (error instanceof StudyStateError || error instanceof StudyValidationError) {
			throw invalid("args", error.message);
		}

		throw error;
	}
}

interface StudySpaceRpc {
	readonly readTopicSpace: (input: { readonly topic: string }, ctx: Ctx<PiRoamPrincipal>) => Promise<TopicSpace>;
	readonly readLibraryIndex: (input: unknown, ctx: Ctx<PiRoamPrincipal>) => Promise<LibraryIndex>;
	readonly answerStudyCheck: (
		input: StudyCheckAnswer,
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<{ readonly passed?: boolean; readonly answerIndex?: number }>;
}

export function studySpaceRpc(libraryDir: () => string): StudySpaceRpc {
	return {
		readTopicSpace: async ({ topic }: { readonly topic: string }, ctx: Ctx<PiRoamPrincipal>) =>
			asPerson(ctx, async () => readTopicSpace(libraryDir(), topic)),
		readLibraryIndex: async (_input: unknown, ctx: Ctx<PiRoamPrincipal>) =>
			asPerson(ctx, async () => readLibraryIndex(libraryDir())),
		answerStudyCheck: async (input: StudyCheckAnswer, ctx: Ctx<PiRoamPrincipal>) =>
			asPerson(ctx, async () => answerStudyCheck(libraryDir(), input, new Date().toISOString())),
	};
}

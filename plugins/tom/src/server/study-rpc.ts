import { type Ctx, forbidden, invalid, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { StudioSnapshot } from "../../contract.ts";
import { tomPlugin } from "../../plugin.ts";
import {
	createTopic,
	type DeskScope,
	openPractice,
	proposeLearnerUpdate,
	proposeStudy,
	readContext,
	recordPractice,
	updateStudy,
} from "../agent/desk.ts";
import type { FileDiffData, LearnerUpdateData, StudyItemData, TopicData } from "../agent/schemas.ts";
import type { TomConfig } from "../config/index.ts";
import { HumanAuthorshipError } from "../domain/index.ts";
import { DomainValidationError } from "../domain/validate.ts";
import {
	type FileDiff,
	LearnerStore,
	type PersonActor,
	StudyConflictError,
	type StudyFile,
	StudyStateError,
	StudyStore,
	StudyValidationError,
	type TopicSource,
	TopicStore,
} from "../library/index.ts";
import { LearnerUpdateEntry, PracticeOpenEntry, StudyProposalEntry } from "../session/entries.ts";
import { PathSafetyError } from "../store/index.ts";

type Principal = PiRoamPrincipal | undefined;

interface StudyRpcDeps {
	readonly runtime: { readonly value: ServerRuntime };
	readonly config: () => TomConfig;
	readonly refresh: (ctx: Ctx<PiRoamPrincipal>) => Promise<StudioSnapshot>;
}

interface Entry {
	readonly kind: string;
	readonly data: Record<string, unknown>;
}

const AUTHOR = { kind: "plugin", plugin: tomPlugin.name, name: "Tom" } as const;

function asArgsError(error: unknown): never {
	if (
		error instanceof StudyValidationError ||
		error instanceof StudyConflictError ||
		error instanceof StudyStateError ||
		error instanceof HumanAuthorshipError ||
		error instanceof DomainValidationError ||
		error instanceof PathSafetyError
	) {
		throw invalid("args", `${error.message}${conflictFiles(error)}`);
	}

	throw error;
}

function conflictFiles(error: unknown): string {
	if (!(error instanceof StudyConflictError) || error.diff.length === 0) {
		return "";
	}

	const changed = error.diff.filter((file) => file.change !== "same").map((file) => `${file.name} (${file.change})`);

	return changed.length > 0 ? ` Changed: ${changed.join(", ")}.` : "";
}

function person(principal: Principal): PersonActor {
	if (principal?.kind !== "person") {
		throw forbidden("Tom: only a person accepts, edits or drops study material; an agent's proposal waits for them");
	}

	return { kind: "person", person: principal.person };
}

function agentSession(principal: Principal): SessionId {
	if (principal?.kind !== "worker") {
		throw forbidden("Tom: study proposals come from a Tom session's agent");
	}

	return principal.session;
}

function changedOnly(diff: readonly FileDiff[]): FileDiff[] {
	return diff
		.filter((file) => file.change !== "same")
		.map((file) => ({ ...file, lines: file.lines.filter((line) => line.op !== "same").slice(0, 400) }));
}

export type StudyRpc = ReturnType<typeof buildStudyRpc>;

export function studyRpc(deps: StudyRpcDeps): StudyRpc {
	return buildStudyRpc(deps);
}

function buildStudyRpc({ runtime, config, refresh }: StudyRpcDeps) {
	const scope = (principal: Principal): DeskScope => ({ config: config(), agentRef: agentSession(principal) });
	const studies = (): StudyStore => new StudyStore(config().storage.libraryDir);
	const learner = (): LearnerStore => new LearnerStore(config().storage.libraryDir);

	const place = async (
		session: SessionId,
		entry: Entry,
		text: string,
		requestId: string,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<boolean> => {
		try {
			await runtime.value.host.root(
				async (root) =>
					(await root.get(SessionControl, { session })).send(
						{ text, author: AUTHOR, entry, requestId, whenBusy: "steer" },
						root,
					),
				ctx,
			);

			return true;
		} catch {
			return false;
		}
	};

	const run = async <T>(fn: () => Promise<T>, ctx: Ctx<PiRoamPrincipal>): Promise<T> => {
		let result: T;

		try {
			result = await fn();
		} catch (error) {
			return asArgsError(error);
		}

		await refresh(ctx).catch(() => undefined);

		return result;
	};

	const proposalText = (title: string, id: string, revision: string, update: boolean): string =>
		`Tom showed the person ${update ? "an update" : "a proposal"} card for "${title}" (study ${id}, ${revision}). ` +
		"They accept, edit or drop it themselves; you cannot accept it. Wait for their decision before building on it.";

	return {
		acceptStudy: async (input: { id: string; expectedRevision: string }, ctx: Ctx<PiRoamPrincipal>) => {
			const actor = person(ctx.principal);

			return structuredClone(
				await run(async () => studies().acceptStudy({ ...input, actor }), ctx),
			) as StudyItemData;
		},
		dropStudy: async (input: { id: string; expectedRevision: string }, ctx: Ctx<PiRoamPrincipal>) => {
			const actor = person(ctx.principal);

			return structuredClone(await run(async () => studies().dropStudy({ ...input, actor }), ctx)) as StudyItemData;
		},
		editStudy: async (input: Omit<Parameters<StudyStore["editStudy"]>[0], "actor">, ctx: Ctx<PiRoamPrincipal>) => {
			const actor = person(ctx.principal);

			return structuredClone(await run(async () => studies().editStudy({ ...input, actor }), ctx)) as StudyItemData;
		},
		readStudyRevision: async (input: { id: string; revision: string }, ctx: Ctx<PiRoamPrincipal>) => {
			person(ctx.principal);

			try {
				const store = studies();
				const item = await store.getStudy(input.id);
				const content = await store.readRevision(input.id, input.revision);

				const diffFromAccepted =
					item?.acceptedRevision !== undefined && item.acceptedRevision !== input.revision
						? await store.diffRevisions(input.id, item.acceptedRevision, input.revision)
						: [];

				const topic = (await new TopicStore(config().storage.libraryDir).listTopics()).find((entry) =>
					entry.studyIds.includes(input.id),
				);

				const cited = new Set(content.revision.sourceIds);

				const sources =
					topic === undefined
						? []
						: (await new TopicStore(config().storage.libraryDir).listSources(topic.id)).filter((source) =>
								cited.has(source.id),
							);

				return structuredClone({
					sources,
					files: content.files,
					changedFiles: content.changedFiles,
					diffFromAccepted,
				}) as {
					files: StudyFile[];
					sources: TopicSource[];
					changedFiles: string[];
					diffFromAccepted: FileDiffData[];
				};
			} catch (error) {
				return asArgsError(error);
			}
		},
		decideLearnerUpdate: async (input: { id: string; action: "accept" | "drop" }, ctx: Ctx<PiRoamPrincipal>) => {
			const actor = person(ctx.principal);

			return structuredClone(
				await run(async () => learner().decideUpdate(input.id, input.action, actor.person), ctx),
			) as LearnerUpdateData;
		},
		agentReadContext: async (input: Parameters<typeof readContext>[1], ctx: Ctx<PiRoamPrincipal>) => {
			const desk = scope(ctx.principal);

			try {
				return await readContext(desk, input);
			} catch (error) {
				return asArgsError(error);
			}
		},
		agentCreateTopic: async (input: Parameters<typeof createTopic>[1], ctx: Ctx<PiRoamPrincipal>) => {
			const desk = scope(ctx.principal);

			return structuredClone(await run(async () => createTopic(desk, input), ctx)) as TopicData;
		},
		agentProposeStudy: async (input: Parameters<typeof proposeStudy>[1], ctx: Ctx<PiRoamPrincipal>) => {
			const desk = scope(ctx.principal);
			const item = await run(async () => proposeStudy(desk, input), ctx);
			const revision = item.pendingRevision ?? "rev-1";

			const cardPlaced = await place(
				agentSession(ctx.principal),
				{
					kind: StudyProposalEntry.kind,
					data: { studyId: item.id, revision, title: item.title, kind: item.kind },
				},
				proposalText(item.title, item.id, revision, false),
				`study:${item.id}:${revision}`,
				ctx,
			);

			return {
				id: item.id,
				revision,
				status: item.status,
				files: input.files.map((file) => file.name),
				sourceIds: [...(item.revisions.at(-1)?.sourceIds ?? [])],
				cardPlaced,
			};
		},
		agentUpdateStudy: async (input: Parameters<typeof updateStudy>[1], ctx: Ctx<PiRoamPrincipal>) => {
			const desk = scope(ctx.principal);
			const { item, diff } = await run(async () => updateStudy(desk, input), ctx);
			const revision = item.pendingRevision ?? "";

			const cardPlaced = await place(
				agentSession(ctx.principal),
				{
					kind: StudyProposalEntry.kind,
					data: { studyId: item.id, revision, title: item.title, kind: item.kind },
				},
				proposalText(item.title, item.id, revision, true),
				`study:${item.id}:${revision}`,
				ctx,
			);

			return {
				id: item.id,
				revision,
				...(item.acceptedRevision !== undefined ? { acceptedRevision: item.acceptedRevision } : {}),
				diff: structuredClone(changedOnly(diff)) as FileDiffData[],
				cardPlaced,
			};
		},
		agentProposeLearnerUpdate: async (
			input: Parameters<typeof proposeLearnerUpdate>[1],
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const desk = scope(ctx.principal);
			const update = await run(async () => proposeLearnerUpdate(desk, input), ctx);

			const cardPlaced = await place(
				agentSession(ctx.principal),
				{
					kind: LearnerUpdateEntry.kind,
					data: { updateId: update.id, target: update.change.target, reason: update.reason },
				},
				`Tom showed the person a proposed change to their ${update.change.target} (${update.id}). ` +
					"Nothing changes until they accept it.",
				`learner:${update.id}`,
				ctx,
			);

			return { id: update.id, state: "proposed" as const, cardPlaced };
		},
		agentRecordPractice: async (input: Parameters<typeof recordPractice>[1], ctx: Ctx<PiRoamPrincipal>) => {
			const desk = scope(ctx.principal);
			const { entry, duplicate } = await run(async () => recordPractice(desk, input), ctx);

			return { id: entry.id, duplicate };
		},
		agentOpenPractice: async (input: Parameters<typeof openPractice>[1], ctx: Ctx<PiRoamPrincipal>) => {
			const desk = scope(ctx.principal);
			let opened: Awaited<ReturnType<typeof openPractice>>;

			try {
				opened = await openPractice(desk, input);
			} catch (error) {
				return asArgsError(error);
			}

			const cardPlaced = await place(
				agentSession(ctx.principal),
				{
					kind: PracticeOpenEntry.kind,
					data: {
						studyId: opened.item.id,
						revision: input.revision,
						title: opened.item.title,
						target: input.target,
						instrumentId: opened.instrument.id,
						instrumentName: opened.instrument.name,
					},
				},
				`Tom offered the person "${opened.item.title}" in ${input.target}; it opens when they choose to.`,
				`practice:${opened.item.id}:${input.revision}:${input.target}:${String(Date.now())}`,
				ctx,
			);

			return { ...input, cardPlaced };
		},
	};
}

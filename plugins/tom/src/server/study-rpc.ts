import {
	type Ctx,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
} from "@earendil-works/pi-roam/v1";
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
import { TomChatOpener } from "../chat/server.ts";
import { TomChatStore } from "../chat/store.ts";
import type { TomConfig } from "../config/index.ts";
import { HumanAuthorshipError } from "../domain/index.ts";
import { DomainValidationError } from "../domain/validate.ts";
import {
	type EvidenceRef,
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
import {
	LearnerUpdateEntry,
	PracticeOpenEntry,
	StudyProposalEntry,
	TopicContinuationEntry,
} from "../session/entries.ts";
import { PathSafetyError, TomLibraryStore } from "../store/index.ts";

type Principal = PiRoamPrincipal | undefined;

interface MadeFrom {
	kind: EvidenceRef["kind"];
	id: string;
	source: EvidenceRef["source"];
	label: string;
	detail?: string;
	found: boolean;
}

async function resolveEvidence(libraryDir: string, refs: readonly EvidenceRef[]): Promise<MadeFrom[]> {
	if (refs.length === 0) {
		return [];
	}

	const library = new TomLibraryStore(libraryDir);
	const learner = new LearnerStore(libraryDir);
	const studyStore = new StudyStore(libraryDir);

	const [practice, probes, goals, skills, instruments] = await Promise.all([
		library.listPracticeLogs(),
		learner.listProbeResults(),
		learner.readGoals(),
		learner.readSkills(),
		library.listInstruments(),
	]);

	const instrumentName = (id: string): string => instruments.find((entry) => entry.id === id)?.name ?? id;
	const out: MadeFrom[] = [];

	for (const ref of refs) {
		const base = { kind: ref.kind, id: ref.id, source: ref.source };
		const note = ref.note !== undefined ? { detail: ref.note } : {};

		switch (ref.kind) {
			case "practice": {
				const entry = practice.find((candidate) => candidate.id === ref.id);
				const block = entry?.blocks[0];

				const bpms = [
					block?.cleanBpms !== undefined ? `clean ${block.cleanBpms.join(", ")} BPM` : undefined,
					block?.failedBpms !== undefined ? `uneven ${block.failedBpms.join(", ")} BPM` : undefined,
				].filter((part) => part !== undefined);

				out.push(
					entry === undefined
						? { ...base, label: ref.id, found: false, ...note }
						: {
								...base,
								label: `${entry.date.slice(0, 10)} · ${instrumentName(entry.instrumentId)} · ${String(entry.durationMin)} min`,
								...(bpms.length > 0 ? { detail: bpms.join(" · ") } : note),
								found: true,
							},
				);

				break;
			}

			case "probe": {
				const result = probes.find((candidate) => candidate.id === ref.id);
				const evaluation = result?.override?.evaluation ?? result?.evaluation;

				out.push(
					result === undefined
						? { ...base, label: ref.id, found: false, ...note }
						: {
								...base,
								label: `${result.date.slice(0, 10)} · ${result.question}`,
								...(evaluation?.passed !== undefined
									? { detail: evaluation.passed ? "passed" : "not yet" }
									: note),
								found: true,
							},
				);

				break;
			}

			case "goal": {
				const goal = goals.goals.find((candidate) => candidate.id === ref.id);
				out.push({ ...base, label: goal?.text ?? ref.id, found: goal !== undefined, ...note });
				break;
			}

			case "skill": {
				const skill = skills.skills.find((candidate) => candidate.id === ref.id);
				out.push({ ...base, label: skill?.title ?? ref.id, found: skill !== undefined, ...note });
				break;
			}

			case "song": {
				const song = await library.getSong(ref.id);
				out.push({ ...base, label: song?.title ?? ref.id, found: song !== undefined, ...note });
				break;
			}

			case "study": {
				const study = await studyStore.getStudy(ref.id);
				out.push({ ...base, label: study?.title ?? ref.id, found: study !== undefined, ...note });
				break;
			}

			case "profile":
				out.push({ ...base, label: "Profile", found: true, ...note });
				break;
		}
	}

	return out;
}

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

	const refuseContinuedHome = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
		const session = agentSession(ctx.principal);
		const store = await ctx.get(TomChatStore, {});
		const row = await store.sessionOf({ workspace: session }, ctx);
		if (row?.continuedTo !== null && row?.continuedTo !== undefined) {
			throw forbidden(
				"Tom: this request continued in its topic session. End this home turn; the topic agent makes the proposals.",
			);
		}
	};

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

				const madeFrom = await resolveEvidence(config().storage.libraryDir, content.revision.evidenceRefs);

				const writesTo = [
					`studies/${input.id}/item.json`,
					...content.files.map((file) => `studies/${input.id}/${input.revision}/${file.name}`),
				];

				return structuredClone({
					sources,
					madeFrom,
					writesTo,
					files: content.files,
					changedFiles: content.changedFiles,
					diffFromAccepted,
				}) as {
					files: StudyFile[];
					sources: TopicSource[];
					madeFrom: MadeFrom[];
					writesTo: string[];
					changedFiles: string[];
					diffFromAccepted: FileDiffData[];
				};
			} catch (error) {
				return asArgsError(error);
			}
		},
		decideStudies: async (
			input: { action: "accept" | "drop"; items: readonly { id: string; expectedRevision: string }[] },
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const actor = person(ctx.principal);
			const store = studies();
			const results: { id: string; ok: boolean; message?: string }[] = [];

			for (const item of input.items) {
				try {
					await (input.action === "accept"
						? store.acceptStudy({ ...item, actor })
						: store.dropStudy({ ...item, actor }));

					results.push({ id: item.id, ok: true });
				} catch (error) {
					results.push({
						id: item.id,
						ok: false,
						message: error instanceof Error ? error.message : String(error),
					});
				}
			}

			await refresh(ctx).catch(() => undefined);

			return { results };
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

			await refuseContinuedHome(ctx);
			const topic = await run(async () => createTopic(desk, input), ctx);
			const store = await ctx.get(TomChatStore, {});
			const source = agentSession(ctx.principal);
			const row = await store.sessionOf({ workspace: source }, ctx);
			if (row?.slot !== "home") {
				return structuredClone(topic) as TopicData;
			}

			const opener = await ctx.get(TomChatOpener, { person: row.person });
			const destination = await opener.open({ topic: topic.id }, ctx);

			await runtime.value.host.root(async (root) => {
				const control = await root.get(SessionControl, { session: sessionOf(destination) });

				await control.send(
					{
						text: `Continue the person's request in this topic: ${input.request}
Topic id: ${topic.id}. Read the learner context, then propose the requested studies here. The topic already exists; do not create it again.`,
						author: AUTHOR,
						requestId: `topic-start:${topic.id}`,
					},
					root,
				);
			}, ctx);

			await store.continueTo({ workspace: source, to: destination }, ctx);

			await place(
				source,
				{
					kind: TopicContinuationEntry.kind,
					data: { topicId: topic.id, title: topic.title, sessionId: destination },
				},
				`This request continues in topic "${topic.title}". End this home turn now; the topic agent is handling it.`,
				`topic-link:${topic.id}`,
				ctx,
			);

			return { ...(structuredClone(topic) as TopicData), sessionId: destination, continued: true };
		},
		agentProposeStudy: async (input: Parameters<typeof proposeStudy>[1], ctx: Ctx<PiRoamPrincipal>) => {
			await refuseContinuedHome(ctx);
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
			await refuseContinuedHome(ctx);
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
			await refuseContinuedHome(ctx);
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
			await refuseContinuedHome(ctx);
			const desk = scope(ctx.principal);
			const { entry, duplicate } = await run(async () => recordPractice(desk, input), ctx);

			return { id: entry.id, duplicate };
		},
		agentOpenPractice: async (input: Parameters<typeof openPractice>[1], ctx: Ctx<PiRoamPrincipal>) => {
			await refuseContinuedHome(ctx);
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

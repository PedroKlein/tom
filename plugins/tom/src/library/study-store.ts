import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { expandHomePath } from "../config/config.ts";
import {
	assertSafeSegment,
	isEnoent,
	readJsonIfExists,
	readTextIfExists,
	sanitizeSlug,
	writeJsonAtomic,
} from "../store/fs-utils.ts";
import { diffFiles, type FileDiff } from "./diff.ts";
import { resolveConfined, withLock } from "./fs.ts";
import { StudyValidationError, validateStudyPayload } from "./payloads.ts";
import { parseCreator, parseEvidenceRef, parseRevisionId, parseStudyItem } from "./records.ts";
import {
	type EvidenceRef,
	type RenderBlock,
	STUDY_KINDS,
	type StudyCreator,
	type StudyDecision,
	type StudyFile,
	type StudyFileRecord,
	type StudyItem,
	type StudyKind,
	type StudyOrigin,
	type StudyRevision,
} from "./types.ts";

const STUDIES_DIR = "studies";
const ITEM_FILE = "item.json";

export class StudyConflictError extends Error {
	readonly itemId: string;
	readonly expected: string | null;
	readonly actual: string | null;
	readonly diff: readonly FileDiff[];

	constructor(
		itemId: string,
		expected: string | null,
		actual: string | null,
		diff: readonly FileDiff[],
		message?: string,
	) {
		super(
			message ??
				`study "${itemId}" changed: expected revision ${expected ?? "none"}, found ${actual ?? "none"}. Reload and decide again.`,
		);

		this.name = "StudyConflictError";
		this.itemId = itemId;
		this.expected = expected;
		this.actual = actual;
		this.diff = diff;
	}
}

export class StudyStateError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "StudyStateError";
	}
}

export interface PersonActor {
	readonly kind: "person";
	readonly person: string;
}

interface RevisionContent {
	readonly files: readonly StudyFile[];
	readonly blocks: readonly RenderBlock[];
	readonly sourceIds?: readonly string[];
	readonly evidenceRefs?: readonly EvidenceRef[];
	readonly uncertainty?: string;
	readonly reason?: string;
}

export interface NewStudyInput extends RevisionContent {
	readonly id?: string;
	readonly kind: StudyKind;
	readonly title: string;
	readonly instrumentIds?: readonly string[];
	readonly skillIds?: readonly string[];
	readonly origin: StudyOrigin;
}

export interface ProposeStudyInput extends NewStudyInput {
	readonly agentRef: string;
}

export interface CreateHumanStudyInput extends NewStudyInput {
	readonly by: string;
}

export interface ReviseStudyInput extends RevisionContent {
	readonly id: string;
	readonly expectedAcceptedRevision: string | null;
	readonly agentRef: string;
	readonly reason: string;
}

export interface DecideStudyInput {
	readonly id: string;
	readonly expectedRevision: string;
	readonly actor: PersonActor;
}

export interface EditStudyInput extends DecideStudyInput, RevisionContent {}

export interface StudyRevisionContent {
	readonly revision: StudyRevision;
	readonly files: readonly StudyFile[];
	readonly changedFiles: readonly string[];
}

export interface StudyListing {
	readonly items: readonly StudyItem[];
	readonly invalid: readonly { readonly id: string; readonly message: string }[];
}

export interface ReconcileResult {
	readonly revised: readonly { readonly id: string; readonly revision: string }[];
	readonly invalid: readonly { readonly id: string; readonly message: string }[];
}

function sha256(content: string): string {
	return createHash("sha256").update(content, "utf8").digest("hex");
}

function nextRevisionId(item: StudyItem): string {
	const max = item.revisions.reduce((acc, rev) => Math.max(acc, Number(rev.id.slice(4))), 0);

	return `rev-${String(max + 1)}`;
}

function assertPerson(actor: PersonActor): string {
	const { kind, person } = actor as { readonly kind?: unknown; readonly person?: unknown };

	if (kind !== "person" || typeof person !== "string" || person.trim().length === 0) {
		throw new StudyStateError("only a person can accept, edit or drop study material");
	}

	return person;
}

function withState(item: StudyItem, id: string, state: StudyRevision["state"], decision?: StudyDecision): StudyItem {
	return {
		...item,
		revisions: item.revisions.map((rev) =>
			rev.id === id ? { ...rev, state, ...(decision !== undefined ? { decision } : {}) } : rev,
		),
	};
}

function withoutPointer(item: StudyItem, pointer: "acceptedRevision" | "pendingRevision"): StudyItem {
	const { [pointer]: _removed, ...rest } = item;

	return rest;
}

function statusOf(item: StudyItem): StudyItem["status"] {
	if (item.acceptedRevision !== undefined) {
		return "accepted";
	}

	return item.pendingRevision !== undefined ? "proposed" : "dropped";
}

function finalize(item: StudyItem, now: string): StudyItem {
	return { ...item, status: statusOf(item), updatedAt: now };
}

export class StudyStore {
	readonly rootDir: string;
	private readonly now: () => string;

	constructor(libraryDir: string, options?: { readonly homeDir?: string; readonly now?: () => string }) {
		this.rootDir = expandHomePath(libraryDir, options?.homeDir);
		this.now = options?.now ?? (() => new Date().toISOString());
	}

	private async path(id: string, ...rest: string[]): Promise<string> {
		return resolveConfined(this.rootDir, STUDIES_DIR, assertSafeSegment(id, "study.id"), ...rest);
	}

	private async lock<T>(id: string, fn: () => Promise<T>): Promise<T> {
		return withLock(`${this.rootDir}\0study\0${id}`, fn);
	}

	private async load(id: string): Promise<StudyItem> {
		const item = await this.getStudy(id);

		if (item === undefined) {
			throw new StudyStateError(`study "${id}" does not exist`);
		}

		return item;
	}

	private async save(item: StudyItem): Promise<StudyItem> {
		const validated = parseStudyItem(item);
		await writeJsonAtomic(await this.path(validated.id, ITEM_FILE), validated);

		return validated;
	}

	private async writeRevisionFiles(
		item: Pick<StudyItem, "id" | "kind" | "revisions">,
		revisionId: string,
		content: RevisionContent,
	): Promise<StudyFileRecord[]> {
		validateStudyPayload(item.kind, content.files, content.blocks);

		const stagingName = `.staging-${randomUUID()}`;
		const staging = await this.path(item.id, stagingName);
		const target = await this.path(item.id, revisionId);

		await mkdir(staging, { recursive: true });

		try {
			for (const file of content.files) {
				await writeFile(await this.path(item.id, stagingName, file.name), file.content, "utf8");
			}

			if (!item.revisions.some((rev) => rev.id === revisionId)) {
				await rm(target, { recursive: true, force: true });
			}

			await rename(staging, target);
		} catch (error) {
			await rm(staging, { recursive: true, force: true });
			throw error;
		}

		return content.files.map((file) => ({ name: file.name, sha256: sha256(file.content) }));
	}

	private buildRevision(
		id: string,
		creator: StudyCreator,
		state: StudyRevision["state"],
		files: readonly StudyFileRecord[],
		content: RevisionContent,
		extra?: { readonly basedOn?: string | undefined; readonly decision?: StudyDecision },
	): StudyRevision {
		return {
			id,
			createdAt: this.now(),
			creator: parseCreator(creator, "creator"),
			state,
			...(extra?.basedOn !== undefined ? { basedOn: extra.basedOn } : {}),
			files,
			blocks: [...content.blocks],
			sourceIds: [...(content.sourceIds ?? [])],
			evidenceRefs: (content.evidenceRefs ?? []).map((ref, index) =>
				parseEvidenceRef(ref, `evidenceRefs[${String(index)}]`),
			),
			...(content.uncertainty !== undefined ? { uncertainty: content.uncertainty } : {}),
			...(content.reason !== undefined ? { reason: content.reason } : {}),
			...(extra?.decision !== undefined ? { decision: extra.decision } : {}),
		};
	}

	private async allocateId(input: NewStudyInput): Promise<string> {
		if (input.id !== undefined) {
			return assertSafeSegment(input.id, "study.id");
		}

		const base = sanitizeSlug(input.title).slice(0, 80);

		for (let n = 1; ; n += 1) {
			const candidate = n === 1 ? base : `${base}-${String(n)}`;

			if ((await this.getStudy(candidate)) === undefined) {
				return candidate;
			}
		}
	}

	private async create(input: NewStudyInput, creator: StudyCreator, accepted: boolean): Promise<StudyItem> {
		if (!STUDY_KINDS.includes(input.kind)) {
			throw new StudyValidationError(`unknown study kind "${input.kind}"`);
		}

		const id = await this.allocateId(input);

		return this.lock(id, async () => {
			if ((await this.getStudy(id)) !== undefined) {
				throw new StudyStateError(`study "${id}" already exists`);
			}

			const now = this.now();
			const shell = { id, kind: input.kind, revisions: [] };
			const files = await this.writeRevisionFiles(shell, "rev-1", input);

			const decision: StudyDecision | undefined = accepted
				? { action: "edit", by: creator.ref, at: now }
				: undefined;

			const revision = this.buildRevision("rev-1", creator, accepted ? "accepted" : "proposed", files, input, {
				...(decision !== undefined ? { decision } : {}),
			});

			return this.save(
				finalize(
					{
						schemaVersion: 1,
						id,
						kind: input.kind,
						title: input.title.trim(),
						purpose: "study",
						status: "proposed",
						instrumentIds: [...(input.instrumentIds ?? [])],
						skillIds: [...(input.skillIds ?? [])],
						creator,
						origin: input.origin,
						revisions: [revision],
						...(accepted ? { acceptedRevision: "rev-1" } : { pendingRevision: "rev-1" }),
						createdAt: now,
						updatedAt: now,
					},
					now,
				),
			);
		});
	}

	async proposeStudy(input: ProposeStudyInput): Promise<StudyItem> {
		return this.create(input, { kind: "agent", ref: input.agentRef }, false);
	}

	async createHumanStudy(input: CreateHumanStudyInput): Promise<StudyItem> {
		return this.create(input, { kind: "human", ref: input.by }, true);
	}

	async reviseStudy(input: ReviseStudyInput): Promise<StudyItem> {
		return this.lock(input.id, async () => {
			const item = await this.load(input.id);
			const actual = item.acceptedRevision ?? null;

			if (item.status === "dropped") {
				throw new StudyStateError(`study "${item.id}" was dropped; propose something new instead`);
			}

			if (actual !== input.expectedAcceptedRevision) {
				const diff =
					input.expectedAcceptedRevision !== null && actual !== null
						? await this.diffRevisions(item.id, input.expectedAcceptedRevision, actual)
						: [];

				throw new StudyConflictError(item.id, input.expectedAcceptedRevision, actual, diff);
			}

			if (actual !== null) {
				const accepted = await this.readRevision(item.id, actual);

				if (accepted.changedFiles.length > 0) {
					throw new StudyConflictError(
						item.id,
						actual,
						actual,
						[],
						`study "${item.id}" ${actual} was edited on disk (${accepted.changedFiles.join(", ")}); reload the library first`,
					);
				}
			}

			const revisionId = nextRevisionId(item);
			const files = await this.writeRevisionFiles(item, revisionId, input);
			let next = item;

			if (item.pendingRevision !== undefined) {
				next = withoutPointer(withState(next, item.pendingRevision, "superseded"), "pendingRevision");
			}

			const revision = this.buildRevision(
				revisionId,
				{ kind: "agent", ref: input.agentRef },
				"proposed",
				files,
				input,
				{
					...(actual !== null ? { basedOn: actual } : {}),
				},
			);

			return this.save(
				finalize({ ...next, revisions: [...next.revisions, revision], pendingRevision: revisionId }, this.now()),
			);
		});
	}

	async acceptStudy(input: DecideStudyInput): Promise<StudyItem> {
		const by = assertPerson(input.actor);

		return this.lock(input.id, async () => {
			const item = await this.load(input.id);

			if (item.pendingRevision !== input.expectedRevision) {
				throw new StudyConflictError(
					item.id,
					input.expectedRevision,
					item.pendingRevision ?? null,
					await this.conflictDiff(item, input.expectedRevision, item.pendingRevision),
				);
			}

			const pending = item.revisions.find((rev) => rev.id === input.expectedRevision);

			if (pending?.basedOn !== item.acceptedRevision) {
				throw new StudyConflictError(
					item.id,
					pending?.basedOn ?? null,
					item.acceptedRevision ?? null,
					await this.conflictDiff(item, pending?.basedOn, item.acceptedRevision),
					`study "${item.id}" ${input.expectedRevision} was based on ${pending?.basedOn ?? "nothing"}, but ${item.acceptedRevision ?? "nothing"} is accepted now; review the difference first`,
				);
			}

			const content = await this.readRevision(item.id, input.expectedRevision);

			if (content.changedFiles.length > 0) {
				throw new StudyConflictError(
					item.id,
					input.expectedRevision,
					input.expectedRevision,
					[],
					`study "${item.id}" ${input.expectedRevision} was edited on disk (${content.changedFiles.join(", ")}); reload before accepting`,
				);
			}

			validateStudyPayload(item.kind, content.files, content.revision.blocks);

			const now = this.now();
			let next = item;

			if (item.acceptedRevision !== undefined) {
				next = withState(next, item.acceptedRevision, "superseded");
			}

			next = withoutPointer(
				withState(next, input.expectedRevision, "accepted", { action: "accept", by, at: now }),
				"pendingRevision",
			);

			return this.save(finalize({ ...next, acceptedRevision: input.expectedRevision }, now));
		});
	}

	async dropStudy(input: DecideStudyInput): Promise<StudyItem> {
		const by = assertPerson(input.actor);

		return this.lock(input.id, async () => {
			const item = await this.load(input.id);
			const now = this.now();
			const decision: StudyDecision = { action: "drop", by, at: now };

			if (item.pendingRevision === input.expectedRevision) {
				const next = withoutPointer(
					withState(item, input.expectedRevision, "dropped", decision),
					"pendingRevision",
				);

				return this.save(finalize(next, now));
			}

			if (item.acceptedRevision === input.expectedRevision) {
				let next = withoutPointer(withState(item, input.expectedRevision, "dropped", decision), "acceptedRevision");

				if (item.pendingRevision !== undefined) {
					next = withoutPointer(withState(next, item.pendingRevision, "dropped", decision), "pendingRevision");
				}

				return this.save(finalize(next, now));
			}

			throw new StudyConflictError(
				item.id,
				input.expectedRevision,
				item.pendingRevision ?? item.acceptedRevision ?? null,
				[],
			);
		});
	}

	async editStudy(input: EditStudyInput): Promise<StudyItem> {
		const by = assertPerson(input.actor);

		return this.lock(input.id, async () => {
			const item = await this.load(input.id);
			const edited = input.expectedRevision;

			if (item.pendingRevision !== edited && item.acceptedRevision !== edited) {
				throw new StudyConflictError(item.id, edited, item.pendingRevision ?? item.acceptedRevision ?? null, []);
			}

			const revisionId = nextRevisionId(item);
			const files = await this.writeRevisionFiles(item, revisionId, input);
			const now = this.now();
			let next = item;

			if (item.acceptedRevision !== undefined) {
				next = withState(next, item.acceptedRevision, "superseded");
			}

			if (item.pendingRevision === edited) {
				next = withoutPointer(withState(next, edited, "superseded"), "pendingRevision");
			}

			const revision = this.buildRevision(revisionId, { kind: "human", ref: by }, "accepted", files, input, {
				basedOn: edited,
				decision: { action: "edit", by, at: now },
			});

			return this.save(
				finalize({ ...next, revisions: [...next.revisions, revision], acceptedRevision: revisionId }, now),
			);
		});
	}

	private async conflictDiff(item: StudyItem, from: string | undefined, to: string | undefined): Promise<FileDiff[]> {
		const known = (id: string | undefined): id is string =>
			id !== undefined && item.revisions.some((rev) => rev.id === id);

		return known(from) && known(to) ? this.diffRevisions(item.id, from, to) : [];
	}

	async getStudy(id: string): Promise<StudyItem | undefined> {
		const raw = await readJsonIfExists(await this.path(id, ITEM_FILE));

		return raw === undefined ? undefined : parseStudyItem(raw);
	}

	async listStudies(options?: { readonly includeDropped?: boolean }): Promise<StudyListing> {
		let names: string[];

		try {
			const entries = await readdir(await resolveConfined(this.rootDir, STUDIES_DIR), { withFileTypes: true });

			names = entries
				.filter((entry) => entry.isDirectory())
				.map((entry) => entry.name)
				.sort((a, b) => a.localeCompare(b));
		} catch (error) {
			if (isEnoent(error)) {
				return { items: [], invalid: [] };
			}

			throw error;
		}

		const items: StudyItem[] = [];
		const invalid: { id: string; message: string }[] = [];

		for (const name of names) {
			try {
				const item = await this.getStudy(name);

				if (item !== undefined && (options?.includeDropped === true || item.status !== "dropped")) {
					items.push(item);
				}
			} catch (error) {
				invalid.push({ id: name, message: error instanceof Error ? error.message : String(error) });
			}
		}

		items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

		return { items, invalid };
	}

	async readRevision(id: string, revisionId: string): Promise<StudyRevisionContent> {
		const item = await this.load(id);
		const revision = item.revisions.find((rev) => rev.id === parseRevisionId(revisionId, "revisionId"));

		if (revision === undefined) {
			throw new StudyStateError(`study "${id}" has no ${revisionId}`);
		}

		const files: StudyFile[] = [];
		const changedFiles: string[] = [];

		for (const record of revision.files) {
			const content = await readTextIfExists(await this.path(id, revision.id, record.name));

			if (content === undefined) {
				changedFiles.push(record.name);
				continue;
			}

			if (sha256(content) !== record.sha256) {
				changedFiles.push(record.name);
			}

			files.push({ name: record.name, content });
		}

		return { revision, files, changedFiles };
	}

	async diffRevisions(id: string, fromRevision: string | undefined, toRevision: string): Promise<FileDiff[]> {
		const toMap = async (revisionId: string | undefined): Promise<Map<string, string>> => {
			if (revisionId === undefined) {
				return new Map();
			}

			const content = await this.readRevision(id, revisionId);

			return new Map(content.files.map((file) => [file.name, file.content]));
		};

		return diffFiles(await toMap(fromRevision), await toMap(toRevision));
	}

	async reconcileExternalEdits(): Promise<ReconcileResult> {
		const { items } = await this.listStudies();
		const revised: { id: string; revision: string }[] = [];
		const invalid: { id: string; message: string }[] = [];

		for (const listed of items) {
			await this.lock(listed.id, async () => {
				const item = await this.load(listed.id);
				let next = item;

				for (const pointer of ["acceptedRevision", "pendingRevision"] as const) {
					const revisionId = next[pointer];

					if (revisionId === undefined) {
						continue;
					}

					const content = await this.readRevision(item.id, revisionId);

					if (content.changedFiles.length === 0) {
						continue;
					}

					const newId = nextRevisionId(next);
					let files: StudyFileRecord[];

					try {
						files = await this.writeRevisionFiles(next, newId, {
							files: content.files,
							blocks: content.revision.blocks,
						});
					} catch (error) {
						invalid.push({ id: item.id, message: error instanceof Error ? error.message : String(error) });
						continue;
					}

					const now = this.now();
					const accepted = pointer === "acceptedRevision";

					const revision = this.buildRevision(
						newId,
						{ kind: "human", ref: "external-edit" },
						accepted ? "accepted" : "proposed",
						files,
						{
							files: content.files,
							blocks: content.revision.blocks,
							sourceIds: content.revision.sourceIds,
							evidenceRefs: content.revision.evidenceRefs,
							reason: `Files edited outside Tom: ${content.changedFiles.join(", ")}`,
						},
						{
							basedOn: accepted ? revisionId : content.revision.basedOn,
							...(accepted ? { decision: { action: "edit" as const, by: "external-edit", at: now } } : {}),
						},
					);

					next = withState(next, revisionId, "superseded");
					next = { ...next, revisions: [...next.revisions, revision], [pointer]: newId };
					revised.push({ id: item.id, revision: newId });
				}

				if (next !== item) {
					await this.save(finalize(next, this.now()));
				}
			});
		}

		return { revised, invalid };
	}
}

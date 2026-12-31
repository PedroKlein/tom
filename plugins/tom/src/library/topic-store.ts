import { readdir } from "node:fs/promises";
import { expandHomePath } from "../config/config.ts";
import { assertSafeSegment, isEnoent, readJsonIfExists, sanitizeSlug, writeJsonAtomic } from "../store/fs-utils.ts";
import { resolveConfined, withLock } from "./fs.ts";
import { parseTopic, parseTopicSource } from "./records.ts";
import { StudyConflictError, StudyStateError } from "./study-store.ts";
import type { Topic, TopicSource } from "./types.ts";

const TOPICS_DIR = "topics";

export interface CreateTopicInput {
	readonly id?: string;
	readonly title: string;
	readonly request: string;
	readonly instrumentIds?: readonly string[];
	readonly sessionId?: string;
}

export interface TopicPatch {
	readonly title?: string;
	readonly sessionId?: string;
	readonly instrumentIds?: readonly string[];
	readonly studyIds?: readonly string[];
}

export interface NewTopicSource {
	readonly url: string;
	readonly note: string;
	readonly accessedAt: string;
}

export class TopicStore {
	readonly rootDir: string;
	private readonly now: () => string;

	constructor(libraryDir: string, options?: { readonly homeDir?: string; readonly now?: () => string }) {
		this.rootDir = expandHomePath(libraryDir, options?.homeDir);
		this.now = options?.now ?? (() => new Date().toISOString());
	}

	private async path(id: string, file: string): Promise<string> {
		return resolveConfined(this.rootDir, TOPICS_DIR, assertSafeSegment(id, "topic.id"), file);
	}

	private async lock<T>(id: string, fn: () => Promise<T>): Promise<T> {
		return withLock(`${this.rootDir}\0topic\0${id}`, fn);
	}

	private async load(id: string): Promise<Topic> {
		const topic = await this.getTopic(id);

		if (topic === undefined) {
			throw new StudyStateError(`topic "${id}" does not exist`);
		}

		return topic;
	}

	private async save(topic: Topic): Promise<Topic> {
		const validated = parseTopic(topic);
		await writeJsonAtomic(await this.path(validated.id, "topic.json"), validated);

		return validated;
	}

	async createTopic(input: CreateTopicInput): Promise<Topic> {
		let id =
			input.id !== undefined ? assertSafeSegment(input.id, "topic.id") : sanitizeSlug(input.title).slice(0, 80);

		if (input.id === undefined) {
			const base = id;

			for (let n = 2; (await this.getTopic(id)) !== undefined; n += 1) {
				id = `${base}-${String(n)}`;
			}
		}

		return this.lock(id, async () => {
			if ((await this.getTopic(id)) !== undefined) {
				throw new StudyStateError(`topic "${id}" already exists`);
			}

			const now = this.now();

			return this.save({
				schemaVersion: 1,
				id,
				title: input.title.trim(),
				request: input.request,
				...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
				instrumentIds: [...(input.instrumentIds ?? [])],
				studyIds: [],
				revision: 1,
				createdAt: now,
				updatedAt: now,
			});
		});
	}

	async getTopic(id: string): Promise<Topic | undefined> {
		const raw = await readJsonIfExists(await this.path(id, "topic.json"));

		return raw === undefined ? undefined : parseTopic(raw);
	}

	async listTopics(): Promise<Topic[]> {
		let names: string[];

		try {
			const entries = await readdir(await resolveConfined(this.rootDir, TOPICS_DIR), { withFileTypes: true });
			names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
		} catch (error) {
			if (isEnoent(error)) {
				return [];
			}

			throw error;
		}

		const topics: Topic[] = [];

		for (const name of names) {
			const topic = await this.getTopic(name);

			if (topic !== undefined) {
				topics.push(topic);
			}
		}

		return topics.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	}

	async updateTopic(id: string, expectedRevision: number, patch: TopicPatch): Promise<Topic> {
		return this.lock(id, async () => {
			const topic = await this.load(id);

			if (topic.revision !== expectedRevision) {
				throw new StudyConflictError(id, String(expectedRevision), String(topic.revision), []);
			}

			return this.save({
				...topic,
				...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
				...(patch.sessionId !== undefined ? { sessionId: patch.sessionId } : {}),
				...(patch.instrumentIds !== undefined ? { instrumentIds: [...patch.instrumentIds] } : {}),
				...(patch.studyIds !== undefined ? { studyIds: [...new Set(patch.studyIds)] } : {}),
				revision: topic.revision + 1,
				updatedAt: this.now(),
			});
		});
	}

	async addStudy(id: string, studyId: string): Promise<Topic> {
		return this.lock(id, async () => {
			const topic = await this.load(id);

			if (topic.studyIds.includes(studyId)) {
				return topic;
			}

			return this.save({
				...topic,
				studyIds: [...topic.studyIds, assertSafeSegment(studyId, "study.id")],
				revision: topic.revision + 1,
				updatedAt: this.now(),
			});
		});
	}

	async listSources(id: string): Promise<TopicSource[]> {
		const raw = await readJsonIfExists(await this.path(id, "sources.json"));

		if (raw === undefined) {
			return [];
		}

		const list = (raw as { readonly sources?: unknown }).sources;

		return Array.isArray(list) ? list.map((item, index) => parseTopicSource(item, `sources[${String(index)}]`)) : [];
	}

	async addSources(id: string, sources: readonly NewTopicSource[]): Promise<TopicSource[]> {
		return this.lock(id, async () => {
			await this.load(id);
			const existing = await this.listSources(id);
			const byUrl = new Map(existing.map((source) => [source.url, source]));
			const added: TopicSource[] = [];
			let n = existing.length;

			for (const source of sources) {
				const known = byUrl.get(source.url);

				if (known !== undefined) {
					added.push(known);
					continue;
				}

				n += 1;
				const parsed = parseTopicSource({ ...source, id: `src-${String(n)}` });
				byUrl.set(parsed.url, parsed);
				added.push(parsed);
			}

			await writeJsonAtomic(await this.path(id, "sources.json"), { sources: [...byUrl.values()] });

			return added;
		});
	}
}

import { readdir } from "node:fs/promises";
import path from "node:path";
import { expandHomePath } from "../config/config.ts";
import { assertSafeSegment, isEnoent, readJsonIfExists, resolveInsideDir, writeJsonAtomic } from "../store/fs-utils.ts";
import { validateCollabThread } from "./operations.ts";
import type { CollabThread } from "./types.ts";

export class CollabStore {
	readonly rootDir: string;

	constructor(libraryDir: string, options?: { readonly homeDir?: string }) {
		this.rootDir = expandHomePath(libraryDir, options?.homeDir);
	}

	private threadFile(itemId: string): string {
		const safeId = assertSafeSegment(itemId, "collab.itemId");

		return resolveInsideDir(this.rootDir, "collab", `${safeId}.json`);
	}

	async saveThread(thread: CollabThread): Promise<CollabThread> {
		const validated = validateCollabThread(thread);
		const filePath = this.threadFile(validated.itemId);
		await writeJsonAtomic(filePath, validated);

		return validated;
	}

	async getThread(itemId: string): Promise<CollabThread | undefined> {
		const raw = await readJsonIfExists(this.threadFile(itemId));

		if (raw === undefined) {
			return undefined;
		}

		return validateCollabThread(raw as CollabThread);
	}

	async listThreads(): Promise<CollabThread[]> {
		const collabDir = resolveInsideDir(this.rootDir, "collab");
		let files: string[];

		try {
			const entries = await readdir(collabDir, { withFileTypes: true });

			files = entries
				.filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
				.map((entry) => path.basename(entry.name, ".json"))
				.sort((a, b) => a.localeCompare(b));
		} catch (error) {
			if (isEnoent(error)) {
				return [];
			}

			throw error;
		}

		const threads: CollabThread[] = [];

		for (const itemId of files) {
			const thread = await this.getThread(itemId);

			if (thread !== undefined) {
				threads.push(thread);
			}
		}

		return threads;
	}
}

import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { expandHomePath } from "../config/config.ts";
import {
	assertOriginalVersionImmutable,
	type Composition,
	type CompositionVersion,
	HumanAuthorshipError,
	type Instrument,
	type InstrumentFamily,
	type MixReport,
	type PracticeLogEntry,
	parseComposition,
	parseInstrument,
	parseMixReport,
	parsePracticeLogEntry,
	parseReference,
	parseSong,
	type Reference,
	type ReferencePurpose,
	type ScoreFormat,
	type Song,
	type SongState,
} from "../domain/index.ts";
import {
	assertSafeSegment,
	isEnoent,
	PathSafetyError,
	readJsonIfExists,
	readTextIfExists,
	resolveInsideDir,
	writeFileAtomic,
	writeJsonAtomic,
} from "./fs-utils.ts";

export const LIBRARY_COLLECTIONS = ["songs", "compositions", "instruments", "references", "mix-reports"] as const;

export type LibraryCollection = (typeof LIBRARY_COLLECTIONS)[number];

type VisualCollection = LibraryCollection | "studies";

export interface SongFilter {
	readonly state?: SongState;
	readonly genreId?: string;
	readonly instrumentId?: string;
}

export interface ReferenceFilter {
	readonly purpose?: ReferencePurpose;
	readonly genreId?: string;
}

export interface InstrumentFilter {
	readonly family?: InstrumentFamily;
}

export interface PracticeLogFilter {
	readonly month?: string;
	readonly from?: string;
	readonly to?: string;
	readonly instrumentId?: string;
}

interface StoredCompositionVersion extends Omit<CompositionVersion, "lyrics"> {
	readonly lyricsFile: string;
}

interface StoredComposition extends Omit<Composition, "originalVersion" | "versions"> {
	readonly originalVersion: StoredCompositionVersion;
	readonly versions: readonly StoredCompositionVersion[];
}

const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
const LYRICS_FILE_RE = /^lyrics-v([1-9]\d*)\.md$/;

function stripVersionLyrics(version: CompositionVersion): StoredCompositionVersion {
	const { lyrics: _lyrics, ...rest } = version;

	return rest;
}

async function listSubdirectories(dirPath: string): Promise<string[]> {
	try {
		const entries = await readdir(dirPath, { withFileTypes: true });

		return entries
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort((a, b) => a.localeCompare(b));
	} catch (error) {
		if (isEnoent(error)) {
			return [];
		}

		throw error;
	}
}

export class TomLibraryStore {
	readonly rootDir: string;

	constructor(libraryDir: string, options?: { readonly homeDir?: string }) {
		this.rootDir = expandHomePath(libraryDir, options?.homeDir);
	}

	private itemDir(collection: VisualCollection, id: string): string {
		const safeId = assertSafeSegment(id, `${collection}.id`);

		return resolveInsideDir(this.rootDir, collection, safeId);
	}

	private itemFile(collection: LibraryCollection, id: string, fileName: string): string {
		return resolveInsideDir(this.itemDir(collection, id), fileName);
	}

	private async saveJsonEntity<T extends { readonly id: string }>(
		collection: LibraryCollection,
		fileName: string,
		raw: T,
		parse: (value: unknown) => T,
	): Promise<T> {
		const validated = parse(raw);
		const target = this.itemFile(collection, validated.id, fileName);

		await writeJsonAtomic(target, validated);

		return validated;
	}

	private async getJsonEntity<T>(
		collection: LibraryCollection,
		fileName: string,
		id: string,
		parse: (value: unknown) => T,
	): Promise<T | undefined> {
		const target = this.itemFile(collection, id, fileName);
		const raw = await readJsonIfExists(target);

		if (raw === undefined) {
			return undefined;
		}

		return parse(raw);
	}

	private async listJsonEntities<T>(
		collection: LibraryCollection,
		fileName: string,
		parse: (value: unknown) => T,
	): Promise<T[]> {
		const collectionDir = resolveInsideDir(this.rootDir, collection);
		const slugs = await listSubdirectories(collectionDir);
		const items: T[] = [];

		for (const slug of slugs) {
			const item = await this.getJsonEntity(collection, fileName, slug, parse);

			if (item !== undefined) {
				items.push(item);
			}
		}

		return items;
	}

	private async deleteEntity(collection: LibraryCollection, id: string): Promise<void> {
		const dir = this.itemDir(collection, id);
		await rm(dir, { recursive: true, force: true });
	}

	async saveInstrument(instrument: Instrument): Promise<Instrument> {
		return this.saveJsonEntity("instruments", "instrument.json", instrument, parseInstrument);
	}

	async getInstrument(id: string): Promise<Instrument | undefined> {
		return this.getJsonEntity("instruments", "instrument.json", id, parseInstrument);
	}

	async listInstruments(filter?: InstrumentFilter): Promise<Instrument[]> {
		const items = await this.listJsonEntities("instruments", "instrument.json", parseInstrument);

		if (filter?.family === undefined) {
			return items;
		}

		return items.filter((item) => item.family === filter.family);
	}

	async deleteInstrument(id: string): Promise<void> {
		await this.deleteEntity("instruments", id);
	}

	async saveSong(song: Song): Promise<Song> {
		return this.saveJsonEntity("songs", "song.json", song, parseSong);
	}

	async getSong(id: string): Promise<Song | undefined> {
		return this.getJsonEntity("songs", "song.json", id, parseSong);
	}

	async listSongs(filter?: SongFilter): Promise<Song[]> {
		const items = await this.listJsonEntities("songs", "song.json", parseSong);

		return items.filter((song) => {
			if (filter?.state !== undefined && song.state !== filter.state) {
				return false;
			}

			if (filter?.genreId !== undefined && !song.genreIds.includes(filter.genreId)) {
				return false;
			}

			if (filter?.instrumentId !== undefined && !song.instrumentIds.includes(filter.instrumentId)) {
				return false;
			}

			return true;
		});
	}

	async deleteSong(id: string): Promise<void> {
		await this.deleteEntity("songs", id);
	}

	async saveSongScore(songId: string, format: ScoreFormat, content: string): Promise<string> {
		const fileName = format === "alphatex" ? "score.alphatex" : "score.musicxml";
		const target = this.itemFile("songs", songId, fileName);

		await writeFileAtomic(target, content);

		return fileName;
	}

	async readSongScore(songId: string, format: ScoreFormat): Promise<string | undefined> {
		const fileName = format === "alphatex" ? "score.alphatex" : "score.musicxml";
		const target = this.itemFile("songs", songId, fileName);

		return readTextIfExists(target);
	}

	async saveComposition(composition: Composition): Promise<Composition> {
		const validated = parseComposition(composition);
		const dir = this.itemDir("compositions", validated.id);
		const jsonPath = resolveInsideDir(dir, "composition.json");
		const v1Path = resolveInsideDir(dir, validated.originalVersion.lyricsFile);

		const existing = await this.getComposition(validated.id);

		if (existing !== undefined) {
			assertOriginalVersionImmutable(existing.originalVersion, validated.originalVersion);
		}

		const existingV1Lyrics = await readTextIfExists(v1Path);

		if (existingV1Lyrics !== undefined && existingV1Lyrics !== validated.originalVersion.lyrics) {
			throw new HumanAuthorshipError("composition.originalVersion.lyrics", "lyrics-v1.md is immutable once created");
		}

		if (existingV1Lyrics === undefined) {
			await writeFileAtomic(v1Path, validated.originalVersion.lyrics);
		}

		for (const version of validated.versions) {
			const versionPath = resolveInsideDir(dir, version.lyricsFile);
			await writeFileAtomic(versionPath, version.lyrics);
		}

		const stored: StoredComposition = {
			...validated,
			originalVersion: stripVersionLyrics(validated.originalVersion),
			versions: validated.versions.map(stripVersionLyrics),
		};

		await writeJsonAtomic(jsonPath, stored);

		return validated;
	}

	private async hydrateVersionLyrics(dir: string, version: unknown): Promise<Record<string, unknown>> {
		if (typeof version !== "object" || version === null || Array.isArray(version)) {
			throw new PathSafetyError("invalid stored composition version");
		}

		const rec = version as Record<string, unknown>;
		const lyricsFile = rec["lyricsFile"];

		if (typeof lyricsFile !== "string" || !LYRICS_FILE_RE.test(lyricsFile)) {
			throw new PathSafetyError(`unsafe lyricsFile reference: "${String(lyricsFile)}"`);
		}

		const filePath = resolveInsideDir(dir, lyricsFile);
		const lyrics = (await readTextIfExists(filePath)) ?? "";

		return { ...rec, lyrics };
	}

	async getComposition(id: string): Promise<Composition | undefined> {
		const dir = this.itemDir("compositions", id);
		const jsonPath = resolveInsideDir(dir, "composition.json");
		const raw = await readJsonIfExists(jsonPath);

		if (raw === undefined) {
			return undefined;
		}

		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			return parseComposition(raw);
		}

		const rec = raw as Record<string, unknown>;
		const hydratedOriginal = await this.hydrateVersionLyrics(dir, rec["originalVersion"]);
		const rawVersions = Array.isArray(rec["versions"]) ? rec["versions"] : [];
		const hydratedVersions: Record<string, unknown>[] = [];

		for (const version of rawVersions) {
			hydratedVersions.push(await this.hydrateVersionLyrics(dir, version));
		}

		return parseComposition({
			...rec,
			originalVersion: hydratedOriginal,
			versions: hydratedVersions,
		});
	}

	async listCompositions(): Promise<Composition[]> {
		const collectionDir = resolveInsideDir(this.rootDir, "compositions");
		const slugs = await listSubdirectories(collectionDir);
		const items: Composition[] = [];

		for (const slug of slugs) {
			const item = await this.getComposition(slug);

			if (item !== undefined) {
				items.push(item);
			}
		}

		return items;
	}

	async deleteComposition(id: string): Promise<void> {
		await this.deleteEntity("compositions", id);
	}

	async saveReference(reference: Reference): Promise<Reference> {
		return this.saveJsonEntity("references", "reference.json", reference, parseReference);
	}

	async getReference(id: string): Promise<Reference | undefined> {
		return this.getJsonEntity("references", "reference.json", id, parseReference);
	}

	async listReferences(filter?: ReferenceFilter): Promise<Reference[]> {
		const items = await this.listJsonEntities("references", "reference.json", parseReference);

		return items.filter((ref) => {
			if (filter?.purpose !== undefined && ref.purpose !== filter.purpose) {
				return false;
			}

			if (filter?.genreId !== undefined && !ref.genreIds.includes(filter.genreId)) {
				return false;
			}

			return true;
		});
	}

	async deleteReference(id: string): Promise<void> {
		await this.deleteEntity("references", id);
	}

	async appendPracticeLog(entry: PracticeLogEntry): Promise<PracticeLogEntry> {
		const validated = parsePracticeLogEntry(entry);
		const monthKey = validated.date.slice(0, 7);

		if (!MONTH_KEY_RE.test(monthKey)) {
			throw new PathSafetyError(`invalid practice log month derived from date: "${validated.date}"`);
		}

		const practiceDir = resolveInsideDir(this.rootDir, "practice");
		const logPath = resolveInsideDir(practiceDir, `${monthKey}.jsonl`);

		await mkdir(practiceDir, { recursive: true });
		await appendFile(logPath, `${JSON.stringify(validated)}\n`, "utf8");

		return validated;
	}

	async listPracticeLogs(filter?: PracticeLogFilter): Promise<PracticeLogEntry[]> {
		const practiceDir = resolveInsideDir(this.rootDir, "practice");
		const fileNames: string[] = [];

		if (filter?.month !== undefined) {
			if (!MONTH_KEY_RE.test(filter.month)) {
				throw new PathSafetyError(`invalid month filter "${filter.month}"; expected YYYY-MM`);
			}

			fileNames.push(`${filter.month}.jsonl`);
		} else {
			try {
				const entries = await readdir(practiceDir, { withFileTypes: true });

				for (const entry of entries) {
					if (entry.isFile() && entry.name.endsWith(".jsonl")) {
						fileNames.push(entry.name);
					}
				}

				fileNames.sort((a, b) => a.localeCompare(b));
			} catch (error) {
				if (isEnoent(error)) {
					return [];
				}

				throw error;
			}
		}

		const results: PracticeLogEntry[] = [];

		for (const fileName of fileNames) {
			const filePath = resolveInsideDir(practiceDir, fileName);
			const text = await readTextIfExists(filePath);

			if (text === undefined) {
				continue;
			}

			const lines = text.split("\n");

			for (const line of lines) {
				const trimmed = line.trim();

				if (trimmed.length === 0) {
					continue;
				}

				const parsed = parsePracticeLogEntry(JSON.parse(trimmed) as unknown);

				if (filter?.instrumentId !== undefined && parsed.instrumentId !== filter.instrumentId) {
					continue;
				}

				if (filter?.from !== undefined && parsed.date < filter.from) {
					continue;
				}

				if (filter?.to !== undefined && parsed.date > filter.to) {
					continue;
				}

				results.push(parsed);
			}
		}

		results.sort((a, b) => a.date.localeCompare(b.date));

		return results;
	}

	async saveMixReport(report: MixReport): Promise<MixReport> {
		return this.saveJsonEntity("mix-reports", "mix-report.json", report, parseMixReport);
	}

	async getMixReport(id: string): Promise<MixReport | undefined> {
		return this.getJsonEntity("mix-reports", "mix-report.json", id, parseMixReport);
	}

	async listMixReports(): Promise<MixReport[]> {
		return this.listJsonEntities("mix-reports", "mix-report.json", parseMixReport);
	}

	async deleteMixReport(id: string): Promise<void> {
		await this.deleteEntity("mix-reports", id);
	}

	async saveVisual(collection: VisualCollection, itemId: string, visualId: string, html: string): Promise<string> {
		const safeVisualId = assertSafeSegment(visualId, "visualId");
		const filePath = resolveInsideDir(this.itemDir(collection, itemId), "visuals", `${safeVisualId}.html`);

		await writeFileAtomic(filePath, html);

		return filePath;
	}

	async readVisual(collection: VisualCollection, itemId: string, visualId: string): Promise<string | undefined> {
		const safeVisualId = assertSafeSegment(visualId, "visualId");
		const filePath = resolveInsideDir(this.itemDir(collection, itemId), "visuals", `${safeVisualId}.html`);

		return readTextIfExists(filePath);
	}

	async listVisuals(collection: VisualCollection, itemId: string): Promise<string[]> {
		const visualsDir = resolveInsideDir(this.itemDir(collection, itemId), "visuals");

		try {
			const entries = await readdir(visualsDir, { withFileTypes: true });

			return entries
				.filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
				.map((entry) => path.basename(entry.name, ".html"))
				.sort((a, b) => a.localeCompare(b));
		} catch (error) {
			if (isEnoent(error)) {
				return [];
			}

			throw error;
		}
	}

	async deleteVisual(collection: VisualCollection, itemId: string, visualId: string): Promise<void> {
		const safeVisualId = assertSafeSegment(visualId, "visualId");
		const filePath = resolveInsideDir(this.itemDir(collection, itemId), "visuals", `${safeVisualId}.html`);

		await rm(filePath, { force: true });
	}
}

export function createTomLibraryStore(libraryDir: string, options?: { readonly homeDir?: string }): TomLibraryStore {
	return new TomLibraryStore(libraryDir, options);
}

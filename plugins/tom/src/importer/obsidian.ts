import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { expandHomePath } from "../config/config.ts";
import type {
	Composition,
	CompositionVersion,
	Genre,
	Reference,
	RhythmLane,
	RhythmPattern,
	Song,
} from "../domain/index.ts";
import { sanitizeSlug, type TomLibraryStore } from "../store/index.ts";
import {
	buildRhythmLaneFromChordGrid,
	buildSongStructureFromChordGrids,
	extractChordGridBlocks,
	parseChordGrid,
} from "./chordgrid.ts";
import { parseObsidianMarkdown } from "./frontmatter.ts";
import type {
	ObsidianCollectionImportStats,
	ObsidianImportOptions,
	ObsidianImportPreview,
	ObsidianImportResult,
	ObsidianImportWarning,
	ObsidianNoteKind,
	ObsidianScannedGenre,
	ObsidianScannedItem,
	ObsidianScanOptions,
	ParsedChordGrid,
} from "./types.ts";

const IGNORED_DIRS = new Set([".obsidian", ".git", ".trash", "node_modules"]);

const BUCKET_FOLDER_KINDS: Readonly<Record<string, ObsidianNoteKind>> = {
	compositions: "composition",
	composicoes: "composition",
	originals: "composition",
	references: "reference",
	referencias: "reference",
	rhythm: "rhythm-pattern",
	rhythms: "rhythm-pattern",
	"rhythm-patterns": "rhythm-pattern",
	grooves: "rhythm-pattern",
	patterns: "rhythm-pattern",
	ritmos: "rhythm-pattern",
	levadas: "rhythm-pattern",
	songs: "song",
	repertoire: "song",
	repertorio: "song",
	musicas: "song",
};

const TAG_KIND_HINTS: Readonly<Record<string, ObsidianNoteKind>> = {
	composition: "composition",
	composicao: "composition",
	original: "composition",
	reference: "reference",
	referencia: "reference",
	"mix-reference": "reference",
	"rhythm-pattern": "rhythm-pattern",
	rhythm: "rhythm-pattern",
	groove: "rhythm-pattern",
	levada: "rhythm-pattern",
	ritmo: "rhythm-pattern",
};

function normalizeSlugKey(input: string): string {
	try {
		return sanitizeSlug(input);
	} catch {
		return "";
	}
}

function toPosixPath(relativePath: string): string {
	return relativePath.split(path.sep).join("/");
}

function mergeSortedUnique(existing: readonly string[], incoming: readonly string[]): string[] {
	const merged = new Set<string>([...existing, ...incoming]);

	return [...merged].sort((a, b) => a.localeCompare(b));
}

function sameJsonWithoutUpdatedAt<T extends { readonly updatedAt: string }>(existing: T, candidate: T): boolean {
	const { updatedAt: _existingUpdated, ...existingRest } = existing;
	const { updatedAt: _candidateUpdated, ...candidateRest } = candidate;

	return JSON.stringify(existingRest) === JSON.stringify(candidateRest);
}

interface DiscoveredFiles {
	readonly markdownPaths: readonly string[];
	readonly skippedFiles: readonly string[];
}

async function walkVaultReadOnly(vaultRoot: string): Promise<DiscoveredFiles> {
	const markdownPaths: string[] = [];
	const skippedFiles: string[] = [];

	const visit = async (currentDir: string): Promise<void> => {
		const entries = await readdir(currentDir, { withFileTypes: true });
		entries.sort((a, b) => a.name.localeCompare(b.name));

		for (const entry of entries) {
			if (entry.isSymbolicLink()) {
				continue;
			}

			if (entry.isDirectory()) {
				if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) {
					continue;
				}

				await visit(path.join(currentDir, entry.name));
				continue;
			}

			if (!entry.isFile() || entry.name.startsWith(".")) {
				continue;
			}

			const fullPath = path.join(currentDir, entry.name);
			const relPath = toPosixPath(path.relative(vaultRoot, fullPath));

			if (entry.name.toLowerCase().endsWith(".md")) {
				markdownPaths.push(relPath);
			} else {
				skippedFiles.push(relPath);
			}
		}
	};

	await visit(vaultRoot);

	return { markdownPaths, skippedFiles };
}

function classifyNoteKind(
	explicitKind: ObsidianNoteKind | undefined,
	folderKindHint: ObsidianNoteKind | undefined,
	tags: readonly string[],
): ObsidianNoteKind {
	if (explicitKind !== undefined) {
		return explicitKind;
	}

	if (folderKindHint !== undefined) {
		return folderKindHint;
	}

	for (const tag of tags) {
		const hint = TAG_KIND_HINTS[normalizeSlugKey(tag)];

		if (hint !== undefined) {
			return hint;
		}
	}

	return "song";
}

function deriveDeterministicId(
	title: string,
	relativePath: string,
	usedIds: Set<string>,
	warnings: ObsidianImportWarning[],
): string {
	const baseFromTitle = normalizeSlugKey(title);
	const withoutExt = relativePath.replace(/\.md$/i, "");
	const fallbackFromPath = normalizeSlugKey(withoutExt) || "item";
	const primary = baseFromTitle.length > 0 ? baseFromTitle : fallbackFromPath;

	if (!usedIds.has(primary)) {
		usedIds.add(primary);

		return primary;
	}

	let disambiguated = fallbackFromPath;
	let suffix = 2;

	while (usedIds.has(disambiguated)) {
		disambiguated = `${fallbackFromPath}-${String(suffix)}`;
		suffix += 1;
	}

	usedIds.add(disambiguated);

	warnings.push({
		relativePath,
		code: "slug-collision",
		message: `Slug "${primary}" already used; disambiguated to "${disambiguated}"`,
	});

	return disambiguated;
}

export async function scanObsidianVault(
	vaultDir: string,
	options?: ObsidianScanOptions,
): Promise<ObsidianImportPreview> {
	const resolvedVaultDir = path.resolve(expandHomePath(vaultDir, options?.homeDir));
	const rootStat = await stat(resolvedVaultDir);

	if (!rootStat.isDirectory()) {
		throw new Error(`Obsidian vault path is not a directory: "${vaultDir}"`);
	}

	const { markdownPaths, skippedFiles } = await walkVaultReadOnly(resolvedVaultDir);
	const warnings: ObsidianImportWarning[] = [];
	const genreMap = new Map<string, { name: string; sourcePaths: Set<string> }>();

	const registerGenre = (name: string, sourcePath: string): string | undefined => {
		const id = normalizeSlugKey(name);

		if (id.length === 0) {
			return undefined;
		}

		const existing = genreMap.get(id);

		if (existing !== undefined) {
			existing.sourcePaths.add(sourcePath);

			return id;
		}

		genreMap.set(id, {
			name: name.trim(),
			sourcePaths: new Set<string>([sourcePath]),
		});

		return id;
	};

	const songs: ObsidianScannedItem[] = [];
	const compositions: ObsidianScannedItem[] = [];
	const references: ObsidianScannedItem[] = [];
	const rhythmPatterns: ObsidianScannedItem[] = [];

	const usedIdsByKind: Record<ObsidianNoteKind, Set<string>> = {
		song: new Set<string>(),
		composition: new Set<string>(),
		reference: new Set<string>(),
		"rhythm-pattern": new Set<string>(),
	};

	for (const relativePath of markdownPaths) {
		const fullPath = path.join(resolvedVaultDir, ...relativePath.split("/"));
		const content = await readFile(fullPath, "utf8");
		const parsedDoc = parseObsidianMarkdown(content, relativePath);

		warnings.push(...parsedDoc.warnings);

		const { blocks, bodyWithoutGrids } = extractChordGridBlocks(parsedDoc.body);

		const chordGrids: ParsedChordGrid[] = blocks.map((block) =>
			parseChordGrid(block, {
				...(parsedDoc.frontmatter.meter !== undefined ? { defaultMeter: parsedDoc.frontmatter.meter } : {}),
				...(parsedDoc.frontmatter.key !== undefined ? { defaultKey: parsedDoc.frontmatter.key } : {}),
				...(parsedDoc.frontmatter.bpm !== undefined ? { defaultBpm: parsedDoc.frontmatter.bpm } : {}),
				...(options?.chordStyle !== undefined ? { chordStyle: options.chordStyle } : {}),
			}),
		);

		for (const grid of chordGrids) {
			for (const token of grid.unrecognizedTokens) {
				warnings.push({
					relativePath,
					code: "unrecognized-chord",
					message: `Unrecognized chord token "${token}" in chordgrid block`,
				});
			}
		}

		const dirPart = path.posix.dirname(relativePath);
		const dirSegments = dirPart === "." ? [] : dirPart.split("/");
		const genreIds = new Set<string>();
		let folderKindHint: ObsidianNoteKind | undefined;
		let runningFolderPath = "";

		for (const segment of dirSegments) {
			runningFolderPath = runningFolderPath.length === 0 ? segment : `${runningFolderPath}/${segment}`;
			const bucketKind = BUCKET_FOLDER_KINDS[normalizeSlugKey(segment)];

			if (bucketKind !== undefined) {
				folderKindHint ??= bucketKind;
				continue;
			}

			const genreId = registerGenre(segment, runningFolderPath);

			if (genreId !== undefined) {
				genreIds.add(genreId);
			}
		}

		for (const fmGenre of parsedDoc.frontmatter.genres) {
			const genreId = registerGenre(fmGenre, "frontmatter");

			if (genreId !== undefined) {
				genreIds.add(genreId);
			}
		}

		const fileStem = path.posix.basename(relativePath, path.posix.extname(relativePath));
		const title = parsedDoc.frontmatter.title ?? parsedDoc.headingTitle ?? fileStem;

		if (
			bodyWithoutGrids.length === 0 &&
			chordGrids.length === 0 &&
			Object.keys(parsedDoc.frontmatter.raw).length === 0
		) {
			warnings.push({
				relativePath,
				code: "empty-note",
				message: "Note has no frontmatter, chordgrid, or body content",
			});
		}

		const kind = classifyNoteKind(parsedDoc.frontmatter.kind, folderKindHint, parsedDoc.frontmatter.tags);
		const id = deriveDeterministicId(title, relativePath, usedIdsByKind[kind], warnings);

		const item: ObsidianScannedItem = {
			kind,
			id,
			title,
			relativePath,
			genreIds: [...genreIds].sort((a, b) => a.localeCompare(b)),
			frontmatter: parsedDoc.frontmatter,
			body: bodyWithoutGrids,
			rawBody: parsedDoc.body.trim(),
			chordGrids,
		};

		switch (kind) {
			case "song":
				songs.push(item);
				break;
			case "composition":
				compositions.push(item);
				break;
			case "reference":
				references.push(item);
				break;
			case "rhythm-pattern":
				rhythmPatterns.push(item);
				break;
		}
	}

	const genres: ObsidianScannedGenre[] = [...genreMap.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([id, entry]) => ({
			id,
			name: entry.name,
			sourcePaths: [...entry.sourcePaths].sort((a, b) => a.localeCompare(b)),
		}));

	return {
		vaultDir: resolvedVaultDir,
		counts: {
			genres: genres.length,
			songs: songs.length,
			compositions: compositions.length,
			references: references.length,
			rhythmPatterns: rhythmPatterns.length,
			skippedFiles: skippedFiles.length,
			warnings: warnings.length,
		},
		genres,
		songs,
		compositions,
		references,
		rhythmPatterns,
		skippedFiles,
		warnings,
	};
}

function formatChordNotesSummary(grids: readonly ParsedChordGrid[]): string | undefined {
	const lines: string[] = [];

	for (const grid of grids) {
		for (const section of grid.sections) {
			const barsText = section.bars
				.map((bar) => {
					const open = bar.repeatStart ? "|:" : "|";
					const close = bar.repeatEnd ? ":|" : "|";

					const body = bar.isRepeatPreviousBar
						? "%"
						: bar.chords
								.map((beat) => {
									if (beat.isContinuation) {
										return "/";
									}

									if (beat.isRest) {
										return "N.C.";
									}

									return beat.normalized ?? beat.raw;
								})
								.join(" ");

					return `${open} ${body} ${close}`;
				})
				.join(" ");

			lines.push(`[${section.label}] (${grid.meter}) ${barsText}`);
		}
	}

	return lines.length > 0 ? lines.join("\n") : undefined;
}

function buildSongCandidate(item: ObsidianScannedItem, existing: Song | undefined, now: string): Song {
	const firstGrid = item.chordGrids[0];
	const key = item.frontmatter.key ?? firstGrid?.key ?? existing?.key ?? "C";
	const bpmTarget = item.frontmatter.bpm ?? firstGrid?.bpm ?? existing?.bpmTarget;
	const structure = buildSongStructureFromChordGrids(item.chordGrids, key);
	const genreIds = mergeSortedUnique(existing?.genreIds ?? [], item.genreIds);
	const state = item.frontmatter.state ?? existing?.state ?? "want-to-learn";
	const tuning = item.frontmatter.tuning ?? existing?.tuning;
	const capo = item.frontmatter.capo ?? existing?.capo;
	const sourceUrl = item.frontmatter.sourceUrl ?? existing?.sourceUrl;
	const notes = item.body.length > 0 ? item.body : existing?.notes;
	const analysis = structure?.analysis ?? existing?.analysis;

	return {
		id: item.id,
		title: item.title,
		artist: item.frontmatter.artist ?? existing?.artist ?? "Unknown",
		instrumentIds: existing?.instrumentIds ?? [],
		genreIds,
		state,
		key,
		...(tuning !== undefined ? { tuning } : {}),
		...(capo !== undefined ? { capo } : {}),
		...(bpmTarget !== undefined ? { bpmTarget } : {}),
		...(existing?.bpmCurrent !== undefined ? { bpmCurrent: existing.bpmCurrent } : {}),
		bpmHistory: existing?.bpmHistory ?? [],
		...(sourceUrl !== undefined ? { sourceUrl } : {}),
		sections: structure?.sections ?? existing?.sections ?? [],
		...(existing?.score !== undefined ? { score: existing.score } : {}),
		focusClips: existing?.focusClips ?? [],
		verifiedBars: existing?.verifiedBars ?? [],
		...(analysis !== undefined ? { analysis } : {}),
		...(existing?.lastPracticedAt !== undefined ? { lastPracticedAt: existing.lastPracticedAt } : {}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
}

function buildCompositionCandidate(
	item: ObsidianScannedItem,
	existing: Composition | undefined,
	now: string,
): Composition {
	const firstGrid = item.chordGrids[0];
	const key = item.frontmatter.key ?? firstGrid?.key ?? existing?.key ?? "C";
	const meter = item.frontmatter.meter ?? firstGrid?.meter ?? existing?.meter ?? "4/4";
	const bpm = item.frontmatter.bpm ?? firstGrid?.bpm ?? existing?.bpm ?? 100;
	const intention = item.frontmatter.intention ?? existing?.intention ?? "";
	const structure = buildSongStructureFromChordGrids(item.chordGrids, key);
	const chordNotes = formatChordNotesSummary(item.chordGrids);
	const lyrics = item.body;

	let originalVersion: CompositionVersion;
	let versions: readonly CompositionVersion[];

	if (existing === undefined) {
		originalVersion = {
			version: 1,
			createdAt: now,
			authorship: { author: "human", source: "human-written" },
			lyrics,
			lyricsFile: "lyrics-v1.md",
			...(chordNotes !== undefined ? { chordNotes } : {}),
		};

		versions = [];
	} else {
		// originalVersion (v1) is immutable once created; subsequent vault edits append a new human-written version.
		originalVersion = existing.originalVersion;
		const latest = existing.versions.at(-1) ?? existing.originalVersion;
		const contentChanged = latest.lyrics !== lyrics || (chordNotes !== undefined && latest.chordNotes !== chordNotes);

		if (contentChanged) {
			const nextVersionNumber = latest.version + 1;

			const nextVersion: CompositionVersion = {
				version: nextVersionNumber,
				createdAt: now,
				authorship: { author: "human", source: "human-written" },
				lyrics,
				lyricsFile: `lyrics-v${String(nextVersionNumber)}.md`,
				...(chordNotes !== undefined ? { chordNotes } : {}),
			};

			versions = [...existing.versions, nextVersion];
		} else {
			versions = existing.versions;
		}
	}

	const analysis = structure?.analysis ?? existing?.analysis;

	return {
		id: item.id,
		title: item.title,
		intention,
		instrumentIds: existing?.instrumentIds ?? [],
		key,
		meter,
		bpm,
		originalVersion,
		versions,
		takes: existing?.takes ?? [],
		mixBounces: existing?.mixBounces ?? [],
		...(analysis !== undefined ? { analysis } : {}),
		studyQuestions: existing?.studyQuestions ?? [],
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
}

function buildReferenceCandidate(item: ObsidianScannedItem, existing: Reference | undefined, now: string): Reference {
	const key = item.frontmatter.key ?? item.chordGrids[0]?.key ?? "C";
	const structure = buildSongStructureFromChordGrids(item.chordGrids, key);
	const genreIds = mergeSortedUnique(existing?.genreIds ?? [], item.genreIds);
	const sourceUrl = item.frontmatter.sourceUrl ?? existing?.sourceUrl;
	const notes = item.body.length > 0 ? item.body : existing?.notes;
	const analysis = structure?.analysis ?? existing?.analysis;

	return {
		id: item.id,
		title: item.title,
		artist: item.frontmatter.artist ?? existing?.artist ?? "Unknown",
		purpose: item.frontmatter.purpose ?? existing?.purpose ?? "listening",
		genreIds,
		...(sourceUrl !== undefined ? { sourceUrl } : {}),
		...(existing?.audioPath !== undefined ? { audioPath: existing.audioPath } : {}),
		...(analysis !== undefined ? { analysis } : {}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
}

function buildRhythmPatternCandidate(
	item: ObsidianScannedItem,
	existing: RhythmPattern | undefined,
	now: string,
): RhythmPattern {
	const firstGrid = item.chordGrids[0];
	const meter = item.frontmatter.meter ?? firstGrid?.meter ?? existing?.meter ?? "4/4";
	const subdivision = item.frontmatter.subdivision ?? existing?.subdivision ?? "sixteenth";
	const bars = firstGrid !== undefined && firstGrid.totalBars > 0 ? firstGrid.totalBars : (existing?.bars ?? 1);
	const baseBpm = item.frontmatter.bpm ?? firstGrid?.bpm;

	const bpmRange =
		baseBpm !== undefined
			? { min: Math.max(40, Math.round(baseBpm * 0.8)), max: Math.min(400, Math.round(baseBpm * 1.2)) }
			: (existing?.bpmRange ?? { min: 80, max: 120 });

	const lanes: readonly RhythmLane[] =
		firstGrid !== undefined && firstGrid.totalBars > 0
			? [buildRhythmLaneFromChordGrid(firstGrid)]
			: (existing?.lanes ?? [{ id: "pulse", label: "Pulse", role: "accent", steps: [2, 0, 1, 0] }]);

	const genreIds = mergeSortedUnique(existing?.genreIds ?? [], item.genreIds);
	const chordSummary = formatChordNotesSummary(item.chordGrids);

	const combinedNotes = [item.body, chordSummary]
		.filter((part): part is string => part !== undefined && part.length > 0)
		.join("\n\n");

	const notes = combinedNotes.length > 0 ? combinedNotes : existing?.notes;

	return {
		id: item.id,
		name: item.title,
		meter,
		subdivision,
		bars,
		bpmRange,
		lanes,
		genreIds,
		...(notes !== undefined ? { notes } : {}),
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
}

function emptyStats(): { created: number; updated: number; unchanged: number } {
	return { created: 0, updated: 0, unchanged: 0 };
}

export async function importObsidianVault(
	vaultDir: string,
	store: TomLibraryStore,
	options?: ObsidianImportOptions,
): Promise<ObsidianImportResult> {
	const preview = await scanObsidianVault(vaultDir, options);
	const now = (options?.now ?? (() => new Date().toISOString()))();

	const genreStats = emptyStats();
	const songStats = emptyStats();
	const compositionStats = emptyStats();
	const referenceStats = emptyStats();
	const rhythmPatternStats = emptyStats();

	const genreSongLinks = new Map<string, string[]>();
	const genreReferenceLinks = new Map<string, string[]>();
	const genreRhythmLinks = new Map<string, string[]>();

	const recordLink = (map: Map<string, string[]>, genreId: string, itemId: string): void => {
		const list = map.get(genreId);

		if (list !== undefined) {
			list.push(itemId);
		} else {
			map.set(genreId, [itemId]);
		}
	};

	for (const item of preview.songs) {
		for (const genreId of item.genreIds) {
			recordLink(genreSongLinks, genreId, item.id);
		}

		const existing = await store.getSong(item.id);
		const candidate = buildSongCandidate(item, existing, now);

		if (existing !== undefined && sameJsonWithoutUpdatedAt(existing, candidate)) {
			songStats.unchanged += 1;
			continue;
		}

		await store.saveSong(candidate);

		if (existing === undefined) {
			songStats.created += 1;
		} else {
			songStats.updated += 1;
		}
	}

	for (const item of preview.compositions) {
		const existing = await store.getComposition(item.id);
		const candidate = buildCompositionCandidate(item, existing, now);

		if (existing !== undefined && sameJsonWithoutUpdatedAt(existing, candidate)) {
			compositionStats.unchanged += 1;
			continue;
		}

		await store.saveComposition(candidate);

		if (existing === undefined) {
			compositionStats.created += 1;
		} else {
			compositionStats.updated += 1;
		}
	}

	for (const item of preview.references) {
		for (const genreId of item.genreIds) {
			recordLink(genreReferenceLinks, genreId, item.id);
		}

		const existing = await store.getReference(item.id);
		const candidate = buildReferenceCandidate(item, existing, now);

		if (existing !== undefined && sameJsonWithoutUpdatedAt(existing, candidate)) {
			referenceStats.unchanged += 1;
			continue;
		}

		await store.saveReference(candidate);

		if (existing === undefined) {
			referenceStats.created += 1;
		} else {
			referenceStats.updated += 1;
		}
	}

	for (const item of preview.rhythmPatterns) {
		for (const genreId of item.genreIds) {
			recordLink(genreRhythmLinks, genreId, item.id);
		}

		const existing = await store.getRhythmPattern(item.id);
		const candidate = buildRhythmPatternCandidate(item, existing, now);

		if (existing !== undefined && sameJsonWithoutUpdatedAt(existing, candidate)) {
			rhythmPatternStats.unchanged += 1;
			continue;
		}

		await store.saveRhythmPattern(candidate);

		if (existing === undefined) {
			rhythmPatternStats.created += 1;
		} else {
			rhythmPatternStats.updated += 1;
		}
	}

	for (const scannedGenre of preview.genres) {
		const existing = await store.getGenre(scannedGenre.id);

		const candidate: Genre = {
			id: scannedGenre.id,
			name: existing?.name ?? scannedGenre.name,
			rhythmPatternIds: mergeSortedUnique(
				existing?.rhythmPatternIds ?? [],
				genreRhythmLinks.get(scannedGenre.id) ?? [],
			),
			harmonyTemplates: existing?.harmonyTemplates ?? [],
			songIds: mergeSortedUnique(existing?.songIds ?? [], genreSongLinks.get(scannedGenre.id) ?? []),
			referenceIds: mergeSortedUnique(existing?.referenceIds ?? [], genreReferenceLinks.get(scannedGenre.id) ?? []),
			interpretationTraits: existing?.interpretationTraits ?? [],
			productionTraits: existing?.productionTraits ?? [],
			...(existing?.notes !== undefined ? { notes: existing.notes } : {}),
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};

		if (existing !== undefined && sameJsonWithoutUpdatedAt(existing, candidate)) {
			genreStats.unchanged += 1;
			continue;
		}

		await store.saveGenre(candidate);

		if (existing === undefined) {
			genreStats.created += 1;
		} else {
			genreStats.updated += 1;
		}
	}

	const statsList: readonly ObsidianCollectionImportStats[] = [
		genreStats,
		songStats,
		compositionStats,
		referenceStats,
		rhythmPatternStats,
	];

	return {
		preview,
		genres: genreStats,
		songs: songStats,
		compositions: compositionStats,
		references: referenceStats,
		rhythmPatterns: rhythmPatternStats,
		totalCreated: statsList.reduce((sum, s) => sum + s.created, 0),
		totalUpdated: statsList.reduce((sum, s) => sum + s.updated, 0),
		totalUnchanged: statsList.reduce((sum, s) => sum + s.unchanged, 0),
		warnings: preview.warnings,
	};
}

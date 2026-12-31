import type { ReferencePurpose, RhythmSubdivision, SongState } from "../domain/index.ts";
import type { ChordSymbolStyle, ParsedChord } from "../i18n/index.ts";

export type ObsidianNoteKind = "song" | "composition" | "reference" | "rhythm-pattern";

export interface ObsidianFrontmatter {
	readonly title?: string;
	readonly artist?: string;
	readonly key?: string;
	readonly bpm?: number;
	readonly meter?: string;
	readonly tuning?: string;
	readonly capo?: number;
	readonly state?: SongState;
	readonly purpose?: ReferencePurpose;
	readonly subdivision?: RhythmSubdivision;
	readonly intention?: string;
	readonly tags: readonly string[];
	readonly genres: readonly string[];
	readonly sourceUrl?: string;
	readonly kind?: ObsidianNoteKind;
	readonly raw: Readonly<Record<string, unknown>>;
}

export interface ChordGridBeat {
	readonly raw: string;
	readonly chord: ParsedChord | null;
	readonly normalized?: string;
	readonly isRest: boolean;
	readonly isContinuation: boolean;
	readonly beats: number;
}

export interface ChordGridBar {
	readonly barNumber: number;
	readonly sectionLabel: string;
	readonly chords: readonly ChordGridBeat[];
	readonly beatsPerBar: number;
	readonly repeatStart: boolean;
	readonly repeatEnd: boolean;
	readonly isRepeatPreviousBar: boolean;
	readonly rawText: string;
}

export interface ChordGridSection {
	readonly label: string;
	readonly startBar: number;
	readonly endBar: number;
	readonly bars: readonly ChordGridBar[];
}

export interface ParsedChordGrid {
	readonly meter: string;
	readonly beatsPerBar: number;
	readonly bpm?: number;
	readonly key?: string;
	readonly sections: readonly ChordGridSection[];
	readonly bars: readonly ChordGridBar[];
	readonly totalBars: number;
	readonly unrecognizedTokens: readonly string[];
}

export type ObsidianWarningCode =
	| "malformed-frontmatter"
	| "invalid-field"
	| "unrecognized-chord"
	| "empty-note"
	| "slug-collision"
	| "skipped-file";

export interface ObsidianImportWarning {
	readonly relativePath: string;
	readonly code: ObsidianWarningCode;
	readonly message: string;
}

export interface ObsidianScannedGenre {
	readonly id: string;
	readonly name: string;
	readonly sourcePaths: readonly string[];
}

export interface ObsidianScannedItem {
	readonly kind: ObsidianNoteKind;
	readonly id: string;
	readonly title: string;
	readonly relativePath: string;
	readonly genreIds: readonly string[];
	readonly frontmatter: ObsidianFrontmatter;
	readonly body: string;
	readonly rawBody: string;
	readonly chordGrids: readonly ParsedChordGrid[];
}

export interface ObsidianPreviewCounts {
	readonly genres: number;
	readonly songs: number;
	readonly compositions: number;
	readonly references: number;
	readonly rhythmPatterns: number;
	readonly skippedFiles: number;
	readonly warnings: number;
}

export interface ObsidianImportPreview {
	readonly vaultDir: string;
	readonly counts: ObsidianPreviewCounts;
	readonly genres: readonly ObsidianScannedGenre[];
	readonly songs: readonly ObsidianScannedItem[];
	readonly compositions: readonly ObsidianScannedItem[];
	readonly references: readonly ObsidianScannedItem[];
	readonly rhythmPatterns: readonly ObsidianScannedItem[];
	readonly skippedFiles: readonly string[];
	readonly warnings: readonly ObsidianImportWarning[];
}

export interface ObsidianScanOptions {
	readonly homeDir?: string;
	readonly chordStyle?: ChordSymbolStyle;
}

export interface ObsidianImportOptions extends ObsidianScanOptions {
	readonly now?: () => string;
}

export interface ObsidianCollectionImportStats {
	readonly created: number;
	readonly updated: number;
	readonly unchanged: number;
}

export interface ObsidianImportResult {
	readonly preview: ObsidianImportPreview;
	readonly genres: ObsidianCollectionImportStats;
	readonly songs: ObsidianCollectionImportStats;
	readonly compositions: ObsidianCollectionImportStats;
	readonly references: ObsidianCollectionImportStats;
	readonly rhythmPatterns: ObsidianCollectionImportStats;
	readonly totalCreated: number;
	readonly totalUpdated: number;
	readonly totalUnchanged: number;
	readonly warnings: readonly ObsidianImportWarning[];
}

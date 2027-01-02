import type { StemSeparatorBackend } from "../health/types.ts";
import type { CommandRunner, PlatformInfo } from "../runner.ts";

export const CANONICAL_STEMS = ["vocals", "drums", "bass", "guitar", "piano", "other"] as const;

export type CanonicalStem = (typeof CANONICAL_STEMS)[number];

export type CanonicalStemPaths = Readonly<Record<CanonicalStem, string>>;

export interface MediaCacheLayout {
	readonly cacheRoot: string;
	readonly sourceKey: string;
	readonly sourceDir: string;
	readonly manifestPath: string;
	readonly sourceVideoPath: string;
	readonly sourceAudioPath: string;
	readonly beatsPath: string;
	readonly beatGridPath: string;
	readonly stemsDir: string;
	readonly stemPaths: CanonicalStemPaths;
	readonly clipsDir: string;
	readonly cropsDir: string;
}

export interface MediaMetadata {
	readonly title?: string;
	readonly artist?: string;
	readonly durationSec?: number;
	readonly sampleRate?: number;
	readonly channels?: number;
	readonly width?: number;
	readonly height?: number;
	readonly fps?: number;
}

export interface FetchMediaResult {
	readonly sourceUrl: string;
	readonly sourceKey: string;
	readonly audioPath: string;
	readonly videoPath?: string;
	readonly metadata: MediaMetadata;
	readonly cached: boolean;
}

export type NormalizedSectionLabel =
	| "Intro"
	| "Verse"
	| "Pre-Chorus"
	| "Chorus"
	| "Bridge"
	| "Solo"
	| "Instrumental"
	| "Break"
	| "Outro";

export interface MusicalSection {
	readonly label: string;
	readonly rawLabel: string;
	readonly startSec: number;
	readonly endSec: number;
}

export interface StructureAnalysisData {
	readonly bpm: number;
	readonly beats: readonly number[];
	readonly downbeats: readonly number[];
	readonly beatPositions?: readonly number[];
	readonly sections: readonly MusicalSection[];
}

export interface StructureAnalysisResult extends StructureAnalysisData {
	readonly beatsPath: string;
	readonly cached: boolean;
}

export interface SeparateStemsResult {
	readonly backend: StemSeparatorBackend;
	readonly model: string;
	readonly stems: CanonicalStemPaths;
	readonly cached: boolean;
}

export interface ClipRequest {
	readonly id: string;
	readonly label?: string;
	readonly startSec: number;
	readonly endSec: number;
	readonly includeVideo?: boolean;
}

export interface ClipArtifact {
	readonly id: string;
	readonly label?: string;
	readonly startSec: number;
	readonly endSec: number;
	readonly includeVideo: boolean;
	readonly path: string;
}

export interface CropRegion {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface CropRequest {
	readonly id: string;
	readonly label?: string;
	readonly startSec?: number;
	readonly endSec?: number;
	readonly region: CropRegion;
	readonly extractKeyframes?: boolean;
	readonly keyframeFps?: number;
}

export interface CropArtifact {
	readonly id: string;
	readonly label?: string;
	readonly startSec?: number;
	readonly endSec?: number;
	readonly region: CropRegion;
	readonly path: string;
	readonly keyframesDir?: string;
	readonly keyframePaths: readonly string[];
}

export interface SliceMediaResult {
	readonly clips: readonly ClipArtifact[];
	readonly crops: readonly CropArtifact[];
	readonly cached: boolean;
}

export interface MediaCacheManifest {
	readonly schemaVersion: 1;
	readonly sourceKey: string;
	readonly sourceUrl: string;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly fetch?: Omit<FetchMediaResult, "cached">;
	readonly structure?: Omit<StructureAnalysisResult, "cached">;
	readonly stems?: Omit<SeparateStemsResult, "cached">;
	readonly slices?: Omit<SliceMediaResult, "cached">;
}

export interface FetchMediaOptions {
	readonly cacheDir: string;
	readonly sourceUrl: string;
	readonly sourceKey?: string;
	readonly includeVideo?: boolean;
	readonly useUvx?: boolean;
	readonly force?: boolean;
	readonly runner?: CommandRunner;
	readonly now?: () => Date;
}

export interface AnalyzeStructureOptions {
	readonly cacheDir: string;
	readonly sourceKey: string;
	readonly sourceUrl?: string;
	readonly audioPath?: string;
	readonly useUvx?: boolean;
	readonly force?: boolean;
	readonly runner?: CommandRunner;
	readonly now?: () => Date;
}

export interface SeparateStemsOptions {
	readonly cacheDir: string;
	readonly sourceKey: string;
	readonly sourceUrl?: string;
	readonly audioPath?: string;
	readonly backend?: StemSeparatorBackend;
	readonly model?: string;
	readonly platformInfo?: PlatformInfo;
	readonly useUvx?: boolean;
	readonly force?: boolean;
	readonly runner?: CommandRunner;
	readonly now?: () => Date;
}

export interface SliceMediaOptions {
	readonly cacheDir: string;
	readonly sourceKey: string;
	readonly sourceUrl?: string;
	readonly audioPath?: string;
	readonly videoPath?: string;
	readonly clips?: readonly ClipRequest[];
	readonly crops?: readonly CropRequest[];
	readonly force?: boolean;
	readonly runner?: CommandRunner;
	readonly now?: () => Date;
}

export type PipelineStage = "fetch" | "structure" | "stems" | "slice";

export type PipelineStageStatus = "started" | "completed" | "cached" | "skipped" | "failed";

export interface PipelineProgressEvent {
	readonly stage: PipelineStage;
	readonly status: PipelineStageStatus;
	readonly progress: number;
	readonly message: string;
	readonly detail?: Readonly<Record<string, unknown>>;
}

export interface CoverMediaPipelineOptions {
	readonly cacheDir: string;
	readonly sourceUrl: string;
	readonly sourceKey?: string;
	readonly includeVideo?: boolean;
	readonly skipStructure?: boolean;
	readonly skipStems?: boolean;
	readonly stemBackend?: StemSeparatorBackend;
	readonly stemModel?: string;
	readonly clips?: readonly ClipRequest[];
	readonly crops?: readonly CropRequest[];
	readonly useUvx?: boolean;
	readonly force?: boolean;
	readonly platformInfo?: PlatformInfo;
	readonly runner?: CommandRunner;
	readonly now?: () => Date;
	readonly onProgress?: (event: PipelineProgressEvent) => void;
}

export interface CoverMediaPipelineResult {
	readonly sourceKey: string;
	readonly sourceDir: string;
	readonly manifestPath: string;
	readonly manifest: MediaCacheManifest;
	readonly fetch: FetchMediaResult;
	readonly structure?: StructureAnalysisResult;
	readonly stems?: SeparateStemsResult;
	readonly slices?: SliceMediaResult;
}

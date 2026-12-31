import { deriveSourceKey, getMediaCacheLayout, readManifest } from "./cache.ts";
import { fetchMedia } from "./fetch.ts";
import { sliceMedia } from "./slice.ts";
import { separateStems } from "./stems.ts";
import { analyzeStructure } from "./structure.ts";
import type {
	CoverMediaPipelineOptions,
	CoverMediaPipelineResult,
	PipelineProgressEvent,
	PipelineStage,
	SeparateStemsResult,
	SliceMediaResult,
	StructureAnalysisResult,
} from "./types.ts";

function emitProgress(
	onProgress: ((event: PipelineProgressEvent) => void) | undefined,
	event: PipelineProgressEvent,
): void {
	if (onProgress !== undefined) {
		onProgress(event);
	}
}

export async function runCoverMediaPipeline(options: CoverMediaPipelineOptions): Promise<CoverMediaPipelineResult> {
	const sourceKey = options.sourceKey ?? deriveSourceKey(options.sourceUrl);
	const layout = getMediaCacheLayout(options.cacheDir, sourceKey);
	const { onProgress } = options;

	const runStage = async <T>(
		stage: PipelineStage,
		startProgress: number,
		endProgress: number,
		startMessage: string,
		fn: () => Promise<T>,
		onSuccess: (value: T) => {
			readonly status: "completed" | "cached";
			readonly message: string;
			readonly detail?: Readonly<Record<string, unknown>>;
		},
	): Promise<T> => {
		emitProgress(onProgress, {
			stage,
			status: "started",
			progress: startProgress,
			message: startMessage,
		});

		try {
			const value = await fn();
			const summary = onSuccess(value);

			emitProgress(onProgress, {
				stage,
				status: summary.status,
				progress: endProgress,
				message: summary.message,
				detail: summary.detail,
			});

			return value;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);

			emitProgress(onProgress, {
				stage,
				status: "failed",
				progress: startProgress,
				message,
			});

			throw error;
		}
	};

	const fetch = await runStage(
		"fetch",
		0,
		0.25,
		"Fetching cover media and inspecting metadata",
		async () =>
			await fetchMedia({
				cacheDir: options.cacheDir,
				sourceUrl: options.sourceUrl,
				sourceKey,
				includeVideo: options.includeVideo,
				useUvx: options.useUvx,
				force: options.force,
				runner: options.runner,
				now: options.now,
			}),
		(res) => ({
			status: res.cached ? "cached" : "completed",
			message: res.cached ? "Reused cached cover media" : "Downloaded cover media",
			detail: {
				audioPath: res.audioPath,
				videoPath: res.videoPath,
				durationSec: res.metadata.durationSec,
			},
		}),
	);

	let structure: StructureAnalysisResult | undefined;

	if (options.skipStructure === true) {
		emitProgress(onProgress, {
			stage: "structure",
			status: "skipped",
			progress: 0.5,
			message: "Skipped beat and section analysis",
		});
	} else {
		structure = await runStage(
			"structure",
			0.25,
			0.5,
			"Analyzing beats, downbeats, and musical sections with allin1",
			async () =>
				await analyzeStructure({
					cacheDir: options.cacheDir,
					sourceKey,
					sourceUrl: options.sourceUrl,
					audioPath: fetch.audioPath,
					useUvx: options.useUvx,
					force: options.force,
					runner: options.runner,
					now: options.now,
				}),
			(res) => ({
				status: res.cached ? "cached" : "completed",
				message: res.cached
					? "Reused cached beat and section analysis"
					: `Detected ${String(res.bpm)} BPM and ${String(res.sections.length)} sections`,
				detail: {
					bpm: res.bpm,
					sectionsCount: res.sections.length,
				},
			}),
		);
	}

	let stems: SeparateStemsResult | undefined;

	if (options.skipStems === true) {
		emitProgress(onProgress, {
			stage: "stems",
			status: "skipped",
			progress: 0.8,
			message: "Skipped 6-stem separation",
		});
	} else {
		stems = await runStage(
			"stems",
			0.5,
			0.8,
			"Separating 6 canonical audio stems",
			async () =>
				await separateStems({
					cacheDir: options.cacheDir,
					sourceKey,
					sourceUrl: options.sourceUrl,
					audioPath: fetch.audioPath,
					backend: options.stemBackend,
					model: options.stemModel,
					platformInfo: options.platformInfo,
					useUvx: options.useUvx,
					force: options.force,
					runner: options.runner,
					now: options.now,
				}),
			(res) => ({
				status: res.cached ? "cached" : "completed",
				message: res.cached
					? "Reused cached 6-stem audio files"
					: `Separated 6 stems with ${res.backend} (${res.model})`,
				detail: {
					backend: res.backend,
					model: res.model,
				},
			}),
		);
	}

	let slices: SliceMediaResult | undefined;
	const hasSlices = (options.clips?.length ?? 0) > 0 || (options.crops?.length ?? 0) > 0;

	if (!hasSlices) {
		emitProgress(onProgress, {
			stage: "slice",
			status: "skipped",
			progress: 1,
			message: "No section clips or fretboard crops requested",
		});
	} else {
		slices = await runStage(
			"slice",
			0.8,
			1,
			"Slicing section clips and fretboard crops with ffmpeg",
			async () =>
				await sliceMedia({
					cacheDir: options.cacheDir,
					sourceKey,
					sourceUrl: options.sourceUrl,
					audioPath: fetch.audioPath,
					videoPath: fetch.videoPath,
					clips: options.clips,
					crops: options.crops,
					force: options.force,
					runner: options.runner,
					now: options.now,
				}),
			(res) => ({
				status: res.cached ? "cached" : "completed",
				message: res.cached
					? "Reused cached clips and crops"
					: `Created ${String(res.clips.length)} clips and ${String(res.crops.length)} crops`,
				detail: {
					clipsCount: res.clips.length,
					cropsCount: res.crops.length,
				},
			}),
		);
	}

	const manifest = await readManifest(layout);

	if (manifest === undefined) {
		throw new Error(`Expected media cache manifest at "${layout.manifestPath}" after pipeline run`);
	}

	return {
		sourceKey,
		sourceDir: layout.sourceDir,
		manifestPath: layout.manifestPath,
		manifest,
		fetch,
		structure,
		stems,
		slices,
	};
}

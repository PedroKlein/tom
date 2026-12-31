import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { assertSafeSegment, fileExists, resolveInsideDir } from "../fs-utils.ts";
import { execCommandRunner } from "../runner.ts";
import { ensureMediaCacheDirs, getMediaCacheLayout, readManifest, updateManifest } from "./cache.ts";
import type {
	ClipArtifact,
	ClipRequest,
	CropArtifact,
	CropRequest,
	SliceMediaOptions,
	SliceMediaResult,
} from "./types.ts";

function validateTimeRange(startSec: number, endSec: number, label: string): void {
	if (!Number.isFinite(startSec) || startSec < 0) {
		throw new Error(`${label} startSec must be a non-negative finite number`);
	}

	if (!Number.isFinite(endSec) || endSec <= startSec) {
		throw new Error(`${label} endSec must be greater than startSec`);
	}
}

function validateCropRequest(crop: CropRequest): void {
	assertSafeSegment(crop.id, "crop.id");

	if (crop.startSec !== undefined && (!Number.isFinite(crop.startSec) || crop.startSec < 0)) {
		throw new Error(`crop "${crop.id}" startSec must be a non-negative finite number`);
	}

	if (crop.endSec !== undefined) {
		const start = crop.startSec ?? 0;

		if (!Number.isFinite(crop.endSec) || crop.endSec <= start) {
			throw new Error(`crop "${crop.id}" endSec must be greater than startSec`);
		}
	}

	const { x, y, width, height } = crop.region;

	if (!Number.isFinite(x) || x < 0 || !Number.isFinite(y) || y < 0) {
		throw new Error(`crop "${crop.id}" region x and y must be non-negative finite numbers`);
	}

	if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
		throw new Error(`crop "${crop.id}" region width and height must be positive finite numbers`);
	}

	if (crop.keyframeFps !== undefined && (!Number.isFinite(crop.keyframeFps) || crop.keyframeFps <= 0)) {
		throw new Error(`crop "${crop.id}" keyframeFps must be a positive finite number`);
	}
}

export function buildClipArgs(inputPath: string, outputPath: string, clip: ClipRequest): readonly string[] {
	const includeVideo = clip.includeVideo ?? false;

	if (includeVideo) {
		return [
			"-y",
			"-ss",
			String(clip.startSec),
			"-to",
			String(clip.endSec),
			"-i",
			inputPath,
			"-c:v",
			"libx264",
			"-c:a",
			"aac",
			outputPath,
		];
	}

	return [
		"-y",
		"-ss",
		String(clip.startSec),
		"-to",
		String(clip.endSec),
		"-i",
		inputPath,
		"-vn",
		"-acodec",
		"pcm_s16le",
		outputPath,
	];
}

export function buildCropArgs(videoPath: string, outputPath: string, crop: CropRequest): readonly string[] {
	const args: string[] = ["-y"];

	if (crop.startSec !== undefined) {
		args.push("-ss", String(crop.startSec));
	}

	if (crop.endSec !== undefined) {
		args.push("-to", String(crop.endSec));
	}

	const { x, y, width, height } = crop.region;
	const filter = `crop=${String(width)}:${String(height)}:${String(x)}:${String(y)}`;

	args.push("-i", videoPath, "-vf", filter, "-c:v", "libx264", "-c:a", "aac", outputPath);

	return args;
}

export function buildKeyframeArgs(croppedVideoPath: string, keyframesDir: string, fps: number): readonly string[] {
	return ["-y", "-i", croppedVideoPath, "-vf", `fps=${String(fps)}`, path.join(keyframesDir, "frame-%04d.jpg")];
}

async function listKeyframeJpgs(keyframesDir: string): Promise<readonly string[]> {
	const entries = await readdir(keyframesDir, { withFileTypes: true });

	return entries
		.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".jpg"))
		.map((entry) => path.join(keyframesDir, entry.name))
		.sort((a, b) => a.localeCompare(b));
}

function slicesMatchRequests(
	cached: Omit<SliceMediaResult, "cached">,
	clips: readonly ClipRequest[],
	crops: readonly CropRequest[],
): boolean {
	if (cached.clips.length !== clips.length || cached.crops.length !== crops.length) {
		return false;
	}

	for (let i = 0; i < clips.length; i += 1) {
		const req = clips[i];
		const art = cached.clips[i];

		if (req === undefined || art === undefined) {
			return false;
		}

		if (
			req.id !== art.id ||
			req.startSec !== art.startSec ||
			req.endSec !== art.endSec ||
			(req.includeVideo ?? false) !== art.includeVideo
		) {
			return false;
		}
	}

	for (let i = 0; i < crops.length; i += 1) {
		const req = crops[i];
		const art = cached.crops[i];

		if (req === undefined || art === undefined) {
			return false;
		}

		if (
			req.id !== art.id ||
			req.startSec !== art.startSec ||
			req.endSec !== art.endSec ||
			req.region.x !== art.region.x ||
			req.region.y !== art.region.y ||
			req.region.width !== art.region.width ||
			req.region.height !== art.region.height ||
			(req.extractKeyframes ?? false) !== (art.keyframesDir !== undefined)
		) {
			return false;
		}
	}

	return true;
}

async function allSliceArtifactsExist(cached: Omit<SliceMediaResult, "cached">): Promise<boolean> {
	for (const clip of cached.clips) {
		if (!(await fileExists(clip.path))) {
			return false;
		}
	}

	for (const crop of cached.crops) {
		if (!(await fileExists(crop.path))) {
			return false;
		}

		for (const framePath of crop.keyframePaths) {
			if (!(await fileExists(framePath))) {
				return false;
			}
		}
	}

	return true;
}

export async function sliceMedia(options: SliceMediaOptions): Promise<SliceMediaResult> {
	const runner = options.runner ?? execCommandRunner;
	const force = options.force ?? false;
	const clipRequests = options.clips ?? [];
	const cropRequests = options.crops ?? [];
	const layout = getMediaCacheLayout(options.cacheDir, options.sourceKey);
	const audioPath = options.audioPath ?? layout.sourceAudioPath;
	const videoPath = options.videoPath ?? layout.sourceVideoPath;

	for (const clip of clipRequests) {
		assertSafeSegment(clip.id, "clip.id");
		validateTimeRange(clip.startSec, clip.endSec, `clip "${clip.id}"`);
	}

	for (const crop of cropRequests) {
		validateCropRequest(crop);
	}

	if (!force) {
		const manifest = await readManifest(layout);

		if (
			manifest?.slices !== undefined &&
			slicesMatchRequests(manifest.slices, clipRequests, cropRequests) &&
			(await allSliceArtifactsExist(manifest.slices))
		) {
			return {
				...manifest.slices,
				cached: true,
			};
		}
	}

	await ensureMediaCacheDirs(layout);

	const clips: ClipArtifact[] = [];

	for (const clip of clipRequests) {
		const includeVideo = clip.includeVideo ?? false;
		const ext = includeVideo ? "mp4" : "wav";
		const inputPath = includeVideo ? videoPath : audioPath;
		const outputPath = resolveInsideDir(layout.clipsDir, `${clip.id}.${ext}`);
		const args = buildClipArgs(inputPath, outputPath, clip);
		const result = await runner({ command: "ffmpeg", args, timeoutMs: 300_000 });

		if (result.exitCode !== 0) {
			throw new Error(`ffmpeg clip "${clip.id}" failed (exit ${String(result.exitCode)}): ${result.stderr}`);
		}

		clips.push({
			id: clip.id,
			label: clip.label,
			startSec: clip.startSec,
			endSec: clip.endSec,
			includeVideo,
			path: outputPath,
		});
	}

	const crops: CropArtifact[] = [];

	for (const crop of cropRequests) {
		const outputPath = resolveInsideDir(layout.cropsDir, `${crop.id}.mp4`);
		const cropArgs = buildCropArgs(videoPath, outputPath, crop);
		const cropResult = await runner({ command: "ffmpeg", args: cropArgs, timeoutMs: 300_000 });

		if (cropResult.exitCode !== 0) {
			throw new Error(`ffmpeg crop "${crop.id}" failed (exit ${String(cropResult.exitCode)}): ${cropResult.stderr}`);
		}

		let keyframesDir: string | undefined;
		let keyframePaths: readonly string[] = [];

		if (crop.extractKeyframes === true) {
			keyframesDir = resolveInsideDir(layout.cropsDir, `${crop.id}-keyframes`);
			await mkdir(keyframesDir, { recursive: true });

			const fps = crop.keyframeFps ?? 1;
			const keyframeArgs = buildKeyframeArgs(outputPath, keyframesDir, fps);
			const keyframeResult = await runner({ command: "ffmpeg", args: keyframeArgs, timeoutMs: 300_000 });

			if (keyframeResult.exitCode !== 0) {
				throw new Error(
					`ffmpeg keyframes for "${crop.id}" failed (exit ${String(keyframeResult.exitCode)}): ${keyframeResult.stderr}`,
				);
			}

			keyframePaths = await listKeyframeJpgs(keyframesDir);
		}

		crops.push({
			id: crop.id,
			label: crop.label,
			startSec: crop.startSec,
			endSec: crop.endSec,
			region: crop.region,
			path: outputPath,
			keyframesDir,
			keyframePaths,
		});
	}

	const persisted: Omit<SliceMediaResult, "cached"> = {
		clips,
		crops,
	};

	await updateManifest(layout, options.sourceUrl ?? options.sourceKey, { slices: persisted }, options.now);

	return {
		...persisted,
		cached: false,
	};
}

import { fileExists } from "../fs-utils.ts";
import { type CommandSpec, execCommandRunner } from "../runner.ts";
import { deriveSourceKey, ensureMediaCacheDirs, getMediaCacheLayout, readManifest, updateManifest } from "./cache.ts";
import type { FetchMediaOptions, FetchMediaResult, MediaMetadata } from "./types.ts";

function parseFiniteNumber(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) {
		return value;
	}

	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);

		if (Number.isFinite(parsed)) {
			return parsed;
		}
	}

	return undefined;
}

function parseFrameRate(value: unknown): number | undefined {
	if (typeof value !== "string" || value.trim().length === 0) {
		return undefined;
	}

	const parts = value.split("/");

	if (parts.length === 2) {
		const numerator = Number(parts[0]);
		const denominator = Number(parts[1]);

		if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0) {
			return Math.round((numerator / denominator) * 1000) / 1000;
		}

		return undefined;
	}

	return parseFiniteNumber(value);
}

export function parseFfprobeMetadata(rawJson: string): MediaMetadata {
	const parsed = JSON.parse(rawJson) as unknown;

	if (typeof parsed !== "object" || parsed === null) {
		throw new Error("ffprobe output must be a JSON object");
	}

	const record = parsed as Record<string, unknown>;

	const format =
		typeof record["format"] === "object" && record["format"] !== null
			? (record["format"] as Record<string, unknown>)
			: undefined;

	const tags =
		format !== undefined && typeof format["tags"] === "object" && format["tags"] !== null
			? (format["tags"] as Record<string, unknown>)
			: undefined;

	const streams = Array.isArray(record["streams"]) ? (record["streams"] as unknown[]) : [];

	let sampleRate: number | undefined;
	let channels: number | undefined;
	let width: number | undefined;
	let height: number | undefined;
	let fps: number | undefined;

	for (const streamItem of streams) {
		if (typeof streamItem !== "object" || streamItem === null) {
			continue;
		}

		const stream = streamItem as Record<string, unknown>;
		const codecType = stream["codec_type"];

		if (codecType === "audio" && sampleRate === undefined) {
			sampleRate = parseFiniteNumber(stream["sample_rate"]);
			channels = parseFiniteNumber(stream["channels"]);
		}

		if (codecType === "video" && width === undefined) {
			width = parseFiniteNumber(stream["width"]);
			height = parseFiniteNumber(stream["height"]);
			fps = parseFrameRate(stream["avg_frame_rate"]) ?? parseFrameRate(stream["r_frame_rate"]);
		}
	}

	const tag = (name: string): string | undefined => {
		const value = tags?.[name];

		return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
	};

	const title = tag("title");
	const artist = tag("artist");

	const durationSec = parseFiniteNumber(format?.["duration"]);

	return {
		title,
		artist,
		durationSec,
		sampleRate,
		channels,
		width,
		height,
		fps,
	};
}

function buildYtDlpCommand(args: readonly string[], useUvx: boolean): CommandSpec {
	if (useUvx) {
		return {
			command: "uvx",
			args: ["yt-dlp", ...args],
			timeoutMs: 600_000,
		};
	}

	return {
		command: "yt-dlp",
		args,
		timeoutMs: 600_000,
	};
}

export async function fetchMedia(options: FetchMediaOptions): Promise<FetchMediaResult> {
	const runner = options.runner ?? execCommandRunner;
	const includeVideo = options.includeVideo ?? true;
	const useUvx = options.useUvx ?? true;
	const force = options.force ?? false;
	const sourceKey = options.sourceKey ?? deriveSourceKey(options.sourceUrl);
	const layout = getMediaCacheLayout(options.cacheDir, sourceKey);

	if (!force) {
		const manifest = await readManifest(layout);

		if (manifest?.fetch !== undefined) {
			const audioExists = await fileExists(manifest.fetch.audioPath);

			const videoSatisfied =
				!includeVideo || (manifest.fetch.videoPath !== undefined && (await fileExists(manifest.fetch.videoPath)));

			if (audioExists && videoSatisfied) {
				return {
					...manifest.fetch,
					cached: true,
				};
			}
		}
	}

	await ensureMediaCacheDirs(layout);

	let videoPath: string | undefined;

	if (includeVideo) {
		const downloadResult = await runner(
			buildYtDlpCommand(
				[
					"--no-playlist",
					"--embed-metadata",
					"-f",
					"bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
					"--merge-output-format",
					"mp4",
					"-o",
					layout.sourceVideoPath,
					options.sourceUrl,
				],
				useUvx,
			),
		);

		if (downloadResult.exitCode !== 0) {
			throw new Error(`yt-dlp download failed (exit ${String(downloadResult.exitCode)}): ${downloadResult.stderr}`);
		}

		videoPath = layout.sourceVideoPath;

		const extractResult = await runner({
			command: "ffmpeg",
			args: [
				"-y",
				"-i",
				layout.sourceVideoPath,
				"-vn",
				"-acodec",
				"pcm_s16le",
				"-ar",
				"44100",
				"-ac",
				"2",
				layout.sourceAudioPath,
			],
			timeoutMs: 300_000,
		});

		if (extractResult.exitCode !== 0) {
			throw new Error(
				`ffmpeg audio extraction failed (exit ${String(extractResult.exitCode)}): ${extractResult.stderr}`,
			);
		}
	} else {
		const downloadResult = await runner(
			buildYtDlpCommand(
				["--no-playlist", "-x", "--audio-format", "wav", "-o", layout.sourceAudioPath, options.sourceUrl],
				useUvx,
			),
		);

		if (downloadResult.exitCode !== 0) {
			throw new Error(
				`yt-dlp audio download failed (exit ${String(downloadResult.exitCode)}): ${downloadResult.stderr}`,
			);
		}
	}

	const probeTarget = videoPath ?? layout.sourceAudioPath;

	const probeResult = await runner({
		command: "ffprobe",
		args: ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", probeTarget],
		timeoutMs: 30_000,
	});

	if (probeResult.exitCode !== 0) {
		throw new Error(`ffprobe failed (exit ${String(probeResult.exitCode)}): ${probeResult.stderr}`);
	}

	const metadata = parseFfprobeMetadata(probeResult.stdout);

	const persisted: Omit<FetchMediaResult, "cached"> = {
		sourceUrl: options.sourceUrl,
		sourceKey: layout.sourceKey,
		audioPath: layout.sourceAudioPath,
		videoPath,
		metadata,
	};

	await updateManifest(layout, options.sourceUrl, { fetch: persisted }, options.now);

	return {
		...persisted,
		cached: false,
	};
}

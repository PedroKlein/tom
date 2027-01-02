import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import type { Static } from "@earendil-works/pi-roam/v1";
import type {
	LearnStepOutputSchema,
	LearnStepResultSchema,
	LearnStepSchema,
	TranscribeResultSchema,
} from "../../contract.ts";
import { getToolDefinition, resolveStemSeparatorRecommendation } from "../health/registry.ts";
import type { StemSeparatorBackend, TomAudioToolId } from "../health/types.ts";
import {
	type CommandResult,
	type CommandRunner,
	execCommandRunner,
	getCurrentPlatform,
	type PlatformInfo,
} from "../runner.ts";
import { type TranscribeRecordingInput, TranscriptionFailed, transcribeRecording } from "../transcription/index.ts";
import { BeatTrackingSetupFailed, trackBeats } from "./beats.ts";
import { ensureMediaCacheDirs, getMediaCacheLayout, readManifest, updateManifest } from "./cache.ts";
import { fetchMedia, parseFfprobeMetadata } from "./fetch.ts";
import { separateStems } from "./stems.ts";
import { analyzeStructure } from "./structure.ts";
import type { FetchMediaResult } from "./types.ts";

type LearnStep = Static<typeof LearnStepSchema>;

interface LearnStepInput {
	readonly step: LearnStep;
	readonly cacheDir: string;
	readonly sourceKey: string;
	readonly sourceUrl?: string | undefined;
	readonly filePath?: string | undefined;
}

type LearnStepOutput = Static<typeof LearnStepOutputSchema>;

type LearnStepResult = Static<typeof LearnStepResultSchema>;

type TranscribeResult = Static<typeof TranscribeResultSchema>;

const TRANSCRIBED_STEMS = ["guitar", "piano"] as const;

const TOOL_OF_COMMAND: Readonly<Record<string, TomAudioToolId>> = {
	uv: "uv",
	uvx: "uv",
	ffmpeg: "ffmpeg",
	ffprobe: "ffmpeg",
	"yt-dlp": "yt-dlp",
	allin1: "allin1",
	demucs: "stem-separator",
	"audio-separator": "stem-separator",
	"mlx-audio-separator": "stem-separator",
};

class MissingToolError extends Error {
	readonly tool: TomAudioToolId;

	constructor(command: string, tool: TomAudioToolId) {
		super(`${command} was not found on this machine's PATH`);
		this.tool = tool;
	}
}

async function commandOnPath(command: string): Promise<boolean> {
	for (const dir of (process.env["PATH"] ?? "").split(path.delimiter)) {
		if (dir.length === 0) {
			continue;
		}

		try {
			await access(path.join(dir, command), constants.X_OK);

			return true;
		} catch {
			// not in this folder
		}
	}

	return false;
}

function tail(text: string, max = 1200): string {
	const trimmed = text.trim();

	return trimmed.length <= max ? trimmed : `…${trimmed.slice(-max)}`;
}

function guardedRunner(runner: CommandRunner, signal: AbortSignal): CommandRunner {
	return async (spec) => {
		signal.throwIfAborted();

		const result: CommandResult = await runner({ ...spec, signal });

		signal.throwIfAborted();

		if (result.notFound === true) {
			throw new MissingToolError(spec.command, TOOL_OF_COMMAND[spec.command] ?? "uv");
		}

		return result;
	};
}

async function viaUvx(
	command: string,
	tool: TomAudioToolId,
	hasCommand: (command: string) => Promise<boolean>,
): Promise<boolean> {
	if (await hasCommand(command)) {
		return false;
	}

	if (await hasCommand("uvx")) {
		return true;
	}

	throw new MissingToolError(command, tool);
}

async function pickStemBackend(
	platformInfo: PlatformInfo,
	hasCommand: (command: string) => Promise<boolean>,
): Promise<{ readonly backend: StemSeparatorBackend; readonly useUvx: boolean }> {
	const recommendation = resolveStemSeparatorRecommendation(platformInfo);

	for (const backend of [recommendation.backend, ...recommendation.fallbackBackends]) {
		if (await hasCommand(backend)) {
			return { backend, useUvx: false };
		}
	}

	return {
		backend: recommendation.backend,
		useUvx: await viaUvx(recommendation.backend, "stem-separator", hasCommand),
	};
}

async function importLocalFile(
	input: LearnStepInput,
	runner: CommandRunner,
): Promise<Omit<FetchMediaResult, "cached"> & { readonly cached: boolean }> {
	const filePath = input.filePath;

	if (filePath === undefined) {
		throw new Error("import needs the local file's path");
	}

	await stat(filePath);

	const layout = getMediaCacheLayout(input.cacheDir, input.sourceKey);

	await ensureMediaCacheDirs(layout);

	const convert = await runner({
		command: "ffmpeg",
		args: ["-y", "-i", filePath, "-vn", "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "2", layout.sourceAudioPath],
		timeoutMs: 300_000,
	});

	if (convert.exitCode !== 0) {
		throw new Error(
			`ffmpeg could not read the file as audio (exit ${String(convert.exitCode)}): ${tail(convert.stderr)}`,
		);
	}

	const video = await videoOf(filePath, runner);
	const sourceUrl = `file:${path.basename(filePath)}`;

	const persisted = {
		sourceUrl,
		sourceKey: layout.sourceKey,
		audioPath: layout.sourceAudioPath,
		...(video.videoPath === undefined ? {} : { videoPath: video.videoPath }),
		metadata: video.metadata,
	};

	await updateManifest(layout, sourceUrl, { fetch: persisted });

	return { ...persisted, cached: false };
}

async function videoOf(
	filePath: string,
	runner: CommandRunner,
): Promise<{ readonly videoPath?: string; readonly metadata: FetchMediaResult["metadata"] }> {
	const probe = await runner({
		command: "ffprobe",
		args: ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", filePath],
		timeoutMs: 30_000,
	});

	if (probe.exitCode !== 0) {
		throw new Error(`ffprobe failed (exit ${String(probe.exitCode)}): ${tail(probe.stderr)}`);
	}

	const metadata = parseFfprobeMetadata(probe.stdout);

	return { ...(metadata.width === undefined ? {} : { videoPath: filePath }), metadata };
}

async function runStep(
	input: LearnStepInput & { readonly step: Exclude<LearnStep, "transcription"> },
	runner: CommandRunner,
	platformInfo: PlatformInfo,
	hasCommand: (command: string) => Promise<boolean>,
): Promise<LearnStepOutput> {
	const { cacheDir, sourceKey } = input;

	switch (input.step) {
		case "download":
		case "import": {
			const fetched =
				input.step === "import"
					? await importLocalFile(input, runner)
					: await fetchMedia({
							cacheDir,
							sourceKey,
							sourceUrl: input.sourceUrl ?? "",
							useUvx: await viaUvx("yt-dlp", "yt-dlp", hasCommand),
							runner,
						});

			const videoPath = fetched.metadata.width === undefined ? undefined : fetched.videoPath;

			return {
				cached: fetched.cached,
				audioPath: fetched.audioPath,
				...(videoPath === undefined ? {} : { videoPath }),
				...(fetched.metadata.title === undefined ? {} : { title: fetched.metadata.title }),
				...(fetched.metadata.artist === undefined ? {} : { artist: fetched.metadata.artist }),
				...(fetched.metadata.durationSec === undefined ? {} : { durationSec: fetched.metadata.durationSec }),
			};
		}

		case "stems": {
			const { backend, useUvx } = await pickStemBackend(platformInfo, hasCommand);
			const stems = await separateStems({ cacheDir, sourceKey, backend, platformInfo, useUvx, runner });

			return { cached: stems.cached, backend: stems.backend, model: stems.model, stems: { ...stems.stems } };
		}

		case "beats": {
			const grid = await trackBeats({ cacheDir, sourceKey, runner });

			return {
				cached: grid.cached,
				bpm: grid.bpm,
				beatsPath: grid.beatsPath,
				beatCount: grid.beats.length,
				downbeats: [...grid.downbeats],
			};
		}

		case "structure": {
			const structure = await analyzeStructure({
				cacheDir,
				sourceKey,
				useUvx: await viaUvx("allin1", "allin1", hasCommand),
				runner,
			});

			return {
				cached: structure.cached,
				bpm: structure.bpm,
				beatsPath: structure.beatsPath,
				beatCount: structure.beats.length,
				downbeats: [...structure.downbeats],
				sections: structure.sections.map((section) => ({ ...section })),
			};
		}
	}
}

function missingTool(error: MissingToolError, platformInfo: PlatformInfo) {
	const tool = getToolDefinition(error.tool, platformInfo);

	return { ok: false, message: error.message, tool: error.tool, installHint: tool.installCommand.display } as const;
}

// A transcription that can't run leaves the song without a score and says why; it never fails the whole learn run.
export async function runTranscription(
	input: TranscribeRecordingInput,
	signal: AbortSignal,
): Promise<TranscribeResult> {
	const platformInfo = getCurrentPlatform();

	try {
		const transcription = await transcribeRecording(input, guardedRunner(execCommandRunner, signal));

		if (transcription === undefined) {
			return { ok: false, unavailable: true, message: "basic-pitch heard no notes in this recording" };
		}

		return {
			ok: true,
			transcription: {
				...transcription,
				coverage: { ...transcription.coverage },
				syncPoints: [...transcription.syncPoints],
				notes: [...transcription.notes],
			},
		};
	} catch (error) {
		if (signal.aborted) {
			return { ok: false, message: "cancelled" };
		}

		if (error instanceof MissingToolError) {
			return { ...missingTool(error, platformInfo), unavailable: true };
		}

		const message = tail(error instanceof Error ? error.message : String(error));

		if (error instanceof TranscriptionFailed && error.setup) {
			return {
				ok: false,
				unavailable: true,
				message,
				tool: "basic-pitch",
				installHint: getToolDefinition("basic-pitch", platformInfo).installCommand.display,
			};
		}

		return { ok: false, unavailable: true, message };
	}
}

async function existing(paths: readonly (readonly [string, string])[]): Promise<Record<string, string>> {
	const found: Record<string, string> = {};

	for (const [name, file] of paths) {
		if (
			await stat(file).then(
				(entry) => entry.isFile(),
				() => false,
			)
		) {
			found[name] = file;
		}
	}

	return found;
}

async function transcribeSource(input: LearnStepInput, signal: AbortSignal): Promise<LearnStepResult> {
	const layout = getMediaCacheLayout(input.cacheDir, input.sourceKey);
	const manifest = await readManifest(layout);
	const stems = await existing(TRANSCRIBED_STEMS.map((stem) => [stem, layout.stemPaths[stem]] as const));

	const beats = await existing([
		["beat_this", layout.beatGridPath],
		["allin1", layout.beatsPath],
	]);

	const beatSource = beats["beat_this"] === undefined ? "allin1" : "beat_this";

	const result = await runTranscription(
		{
			audioPath: layout.sourceAudioPath,
			stems,
			beatsPath: beats[beatSource],
			beatSource,
			instrument: "any",
			title: manifest?.fetch?.metadata.title ?? "Transcription",
		},
		signal,
	);

	return result.ok ? { ok: true, output: { transcription: result.transcription } } : result;
}

export async function runLearnStep(input: LearnStepInput, signal: AbortSignal): Promise<LearnStepResult> {
	const platformInfo = getCurrentPlatform();
	const runner = guardedRunner(execCommandRunner, signal);

	if (input.step === "transcription") {
		return transcribeSource(input, signal);
	}

	const step = input.step;

	try {
		return {
			ok: true,
			output: await runStep({ ...input, step }, runner, platformInfo, commandOnPath),
		};
	} catch (error) {
		if (signal.aborted) {
			return { ok: false, message: "cancelled" };
		}

		if (error instanceof MissingToolError) {
			return { ...missingTool(error, platformInfo), ...(step === "beats" ? { unavailable: true } : {}) };
		}

		// Without beat_this the transcription lays its bars on allin1's beats, as before.
		if (error instanceof BeatTrackingSetupFailed) {
			return {
				ok: false,
				unavailable: true,
				message: tail(error.message),
				tool: "beat-this",
				installHint: getToolDefinition("beat-this", platformInfo).installCommand.display,
			};
		}

		return { ok: false, message: tail(error instanceof Error ? error.message : String(error)) };
	}
}

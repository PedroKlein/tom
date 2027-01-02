import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createTomAudioServerHarness } from "../server.ts";
import {
	CANONICAL_STEMS,
	type CommandRunner,
	type CommandSpec,
	deriveSourceKey,
	getMediaCacheLayout,
	PathSafetyError,
	type PipelineProgressEvent,
	type PlatformInfo,
	parseAllin1Output,
	readManifest,
	runCoverMediaPipeline,
	separateStems,
} from "../src/index.ts";
import { createTomAudioWorkerTools } from "../worker.ts";

const APPLE_SILICON: PlatformInfo = { platform: "darwin", arch: "arm64" };
const LINUX_X64: PlatformInfo = { platform: "linux", arch: "x64" };

const SAMPLE_FFPROBE_JSON = JSON.stringify({
	format: {
		duration: "214.5",
		tags: {
			title: "Chega de Saudade (Violão Cover)",
		},
	},
	streams: [
		{
			codec_type: "video",
			width: 1920,
			height: 1080,
			avg_frame_rate: "30000/1001",
		},
		{
			codec_type: "audio",
			sample_rate: "44100",
			channels: 2,
		},
	],
});

const SAMPLE_ALLIN1_JSON = {
	bpm: 122,
	beats: [0.5, 1.0, 1.5, 2.0, 2.5],
	downbeats: [0.5, 2.5],
	beat_positions: [1, 2, 3, 4, 1],
	segments: [
		{ start: 0.0, end: 0.0, label: "start" },
		{ start: 0.0, end: 12.0, label: "intro" },
		{ start: 12.0, end: 44.0, label: "verse" },
		{ start: 44.0, end: 76.0, label: "chorus" },
		{ start: 76.0, end: 108.0, label: "bridge" },
		{ start: 108.0, end: 132.0, label: "outro" },
		{ start: 132.0, end: 132.0, label: "end" },
	],
};

async function withTempCacheDir(fn: (cacheDir: string) => Promise<void>): Promise<void> {
	const dir = await mkdtemp(path.join(os.tmpdir(), "tom-audio-test-"));

	try {
		await fn(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

describe("tom-audio local cacheDir media pipeline", () => {
	it("derives deterministic safe sourceKeys and rejects path traversal", () => {
		const yt1 = deriveSourceKey("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
		const yt2 = deriveSourceKey("https://youtu.be/dQw4w9WgXcQ?t=12");
		const yt3 = deriveSourceKey("https://youtube.com/shorts/dQw4w9WgXcQ");

		assert.equal(yt1, "yt-dQw4w9WgXcQ");
		assert.equal(yt2, "yt-dQw4w9WgXcQ");
		assert.equal(yt3, "yt-dQw4w9WgXcQ");

		const other1 = deriveSourceKey("https://example.com/audio/bossa.mp3");
		const other2 = deriveSourceKey("https://example.com/audio/bossa.mp3");
		assert.equal(other1, other2);
		assert.match(other1, /^src-[a-f0-9]{16}$/);

		assert.throws(() => getMediaCacheLayout("/tmp/cache", "../escape"), PathSafetyError);
		assert.throws(() => getMediaCacheLayout("/tmp/cache", "a/b"), PathSafetyError);
	});

	it("parses and normalizes allin1 beats, downbeats, BPM, and musical sections", () => {
		const parsed = parseAllin1Output(SAMPLE_ALLIN1_JSON);
		assert.equal(parsed.bpm, 122);
		assert.deepEqual(parsed.beats, [0.5, 1.0, 1.5, 2.0, 2.5]);
		assert.deepEqual(parsed.downbeats, [0.5, 2.5]);
		assert.deepEqual(parsed.beatPositions, [1, 2, 3, 4, 1]);

		assert.deepEqual(
			parsed.sections.map((s) => s.label),
			["Intro", "Verse", "Chorus", "Bridge", "Outro"],
		);

		const intro = parsed.sections[0];
		assert.ok(intro !== undefined);
		assert.equal(intro.startSec, 0);
		assert.equal(intro.endSec, 12);
	});

	it("runs the full cover media pipeline, persists manifest, emits ordered progress, and short-circuits on cache hit", async () => {
		await withTempCacheDir(async (cacheDir) => {
			const calls: CommandSpec[] = [];

			const runner: CommandRunner = async (spec) => {
				calls.push(spec);

				if (spec.command === "uvx" && spec.args[0] === "yt-dlp") {
					const outIdx = spec.args.indexOf("-o");
					const outPath = spec.args[outIdx + 1];
					assert.ok(outPath !== undefined);
					await writeFile(outPath, "fake-mp4-video");

					return { exitCode: 0, stdout: "downloaded", stderr: "" };
				}

				if (spec.command === "ffprobe") {
					return { exitCode: 0, stdout: SAMPLE_FFPROBE_JSON, stderr: "" };
				}

				if (spec.command === "uvx" && spec.args.includes("allin1")) {
					assert.deepEqual(spec.args.slice(0, spec.args.indexOf("--out-dir")), [
						"--from",
						"allin1",
						"--python",
						"3.11",
						"--with",
						"git+https://github.com/CPJKU/madmom",
						"--with",
						"natten==0.17.4",
						"--with",
						"torch==2.7.1",
						"--with",
						"setuptools",
						"--no-build-isolation-package",
						"natten",
						"allin1",
					]);

					assert.deepEqual(spec.env, { CXXFLAGS: "-Wno-invalid-specialization" });
					const outDirIdx = spec.args.indexOf("--out-dir");
					const outDir = spec.args[outDirIdx + 1];
					assert.ok(outDir !== undefined);
					await writeFile(path.join(outDir, "source.json"), JSON.stringify(SAMPLE_ALLIN1_JSON));

					return { exitCode: 0, stdout: "", stderr: "" };
				}

				if (spec.command === "uvx" && spec.args[0] === "mlx-audio-separator") {
					const outDirIdx = spec.args.indexOf("--output_dir");
					const outDir = spec.args[outDirIdx + 1];
					assert.ok(outDir !== undefined);
					await writeFile(path.join(outDir, "source_(Vocals)_BS-RoFormer-SW.wav"), "v");
					await writeFile(path.join(outDir, "source_(Drums)_BS-RoFormer-SW.wav"), "d");
					await writeFile(path.join(outDir, "source_(Bass)_BS-RoFormer-SW.wav"), "b");
					await writeFile(path.join(outDir, "source_(Guitar)_BS-RoFormer-SW.wav"), "g");
					await writeFile(path.join(outDir, "source_(Piano)_BS-RoFormer-SW.wav"), "p");
					await writeFile(path.join(outDir, "source_(Other)_BS-RoFormer-SW.wav"), "o");

					return { exitCode: 0, stdout: "", stderr: "" };
				}

				if (spec.command === "ffmpeg") {
					const outputArg = spec.args[spec.args.length - 1];
					assert.ok(outputArg !== undefined);

					if (outputArg.includes("frame-%04d.jpg")) {
						const frameDir = path.dirname(outputArg);
						await mkdir(frameDir, { recursive: true });
						await writeFile(path.join(frameDir, "frame-0001.jpg"), "jpg1");
						await writeFile(path.join(frameDir, "frame-0002.jpg"), "jpg2");
					} else {
						await mkdir(path.dirname(outputArg), { recursive: true });
						await writeFile(outputArg, "ffmpeg-output");
					}

					return { exitCode: 0, stdout: "", stderr: "" };
				}

				throw new Error(`Unexpected command: ${spec.command} ${spec.args.join(" ")}`);
			};

			const events: PipelineProgressEvent[] = [];
			const sourceUrl = "https://www.youtube.com/watch?v=bossaCover99";

			const firstRun = await runCoverMediaPipeline({
				cacheDir,
				sourceUrl,
				platformInfo: APPLE_SILICON,
				runner,
				now: () => new Date("2026-04-01T15:00:00.000Z"),
				clips: [
					{ id: "intro-audio", label: "Intro", startSec: 0, endSec: 12 },
					{ id: "chorus-video", label: "Chorus", startSec: 44, endSec: 76, includeVideo: true },
				],
				crops: [
					{
						id: "fretboard-left-hand",
						label: "Left Hand",
						startSec: 12,
						endSec: 20,
						region: { x: 320, y: 400, width: 800, height: 360 },
						extractKeyframes: true,
						keyframeFps: 2,
					},
				],
				onProgress: (event) => {
					events.push(event);
				},
			});

			assert.equal(firstRun.sourceKey, "yt-bossaCover99");
			assert.equal(firstRun.fetch.cached, false);
			assert.equal(firstRun.fetch.metadata.title, "Chega de Saudade (Violão Cover)");
			assert.equal(firstRun.fetch.metadata.durationSec, 214.5);
			assert.equal(firstRun.fetch.metadata.width, 1920);
			assert.equal(firstRun.fetch.metadata.fps, 29.97);

			assert.ok(firstRun.structure !== undefined);
			assert.equal(firstRun.structure.bpm, 122);
			assert.equal(firstRun.structure.sections.length, 5);

			assert.ok(firstRun.stems !== undefined);
			assert.equal(firstRun.stems.backend, "mlx-audio-separator");
			assert.equal(firstRun.stems.model, "BS-RoFormer-SW");

			for (const stem of CANONICAL_STEMS) {
				assert.ok(firstRun.stems.stems[stem].endsWith(path.join("stems", `${stem}.wav`)));
			}

			assert.ok(firstRun.slices !== undefined);
			assert.equal(firstRun.slices.clips.length, 2);
			assert.equal(firstRun.slices.crops.length, 1);

			const firstCrop = firstRun.slices.crops[0];
			assert.ok(firstCrop !== undefined);
			assert.equal(firstCrop.keyframePaths.length, 2);

			const cropFfmpegCall = calls.find((c) => c.command === "ffmpeg" && c.args.includes("crop=800:360:320:400"));
			assert.ok(cropFfmpegCall !== undefined);
			assert.ok(cropFfmpegCall.args.includes("-ss"));
			assert.ok(cropFfmpegCall.args.includes("12"));
			assert.ok(cropFfmpegCall.args.includes("-to"));
			assert.ok(cropFfmpegCall.args.includes("20"));

			const keyframeFfmpegCall = calls.find((c) => c.command === "ffmpeg" && c.args.includes("fps=2"));
			assert.ok(keyframeFfmpegCall !== undefined);

			assert.deepEqual(
				events.map((e) => `${e.stage}:${e.status}`),
				[
					"fetch:started",
					"fetch:completed",
					"structure:started",
					"structure:completed",
					"stems:started",
					"stems:completed",
					"slice:started",
					"slice:completed",
				],
			);

			const layout = getMediaCacheLayout(cacheDir, firstRun.sourceKey);
			const persistedManifest = await readManifest(layout);
			assert.ok(persistedManifest !== undefined);
			assert.equal(persistedManifest.schemaVersion, 1);
			assert.equal(persistedManifest.stems?.backend, "mlx-audio-separator");

			const callsBeforeSecondRun = calls.length;
			const cachedEvents: PipelineProgressEvent[] = [];

			const secondRun = await runCoverMediaPipeline({
				cacheDir,
				sourceUrl,
				platformInfo: APPLE_SILICON,
				runner,
				clips: [
					{ id: "intro-audio", label: "Intro", startSec: 0, endSec: 12 },
					{ id: "chorus-video", label: "Chorus", startSec: 44, endSec: 76, includeVideo: true },
				],
				crops: [
					{
						id: "fretboard-left-hand",
						label: "Left Hand",
						startSec: 12,
						endSec: 20,
						region: { x: 320, y: 400, width: 800, height: 360 },
						extractKeyframes: true,
						keyframeFps: 2,
					},
				],
				onProgress: (event) => {
					cachedEvents.push(event);
				},
			});

			assert.equal(calls.length, callsBeforeSecondRun, "cache hit must not invoke external tools");
			assert.equal(secondRun.fetch.cached, true);
			assert.equal(secondRun.structure?.cached, true);
			assert.equal(secondRun.stems?.cached, true);
			assert.equal(secondRun.slices?.cached, true);

			assert.deepEqual(
				cachedEvents.map((e) => `${e.stage}:${e.status}`),
				[
					"fetch:started",
					"fetch:cached",
					"structure:started",
					"structure:cached",
					"stems:started",
					"stems:cached",
					"slice:started",
					"slice:cached",
				],
			);

			const forcedRun = await runCoverMediaPipeline({
				cacheDir,
				sourceUrl,
				platformInfo: APPLE_SILICON,
				runner,
				force: true,
				skipStructure: true,
				skipStems: true,
			});

			assert.ok(calls.length > callsBeforeSecondRun, "force: true must re-run stages");
			assert.equal(forcedRun.fetch.cached, false);
		});
	});

	it("normalizes nested demucs fallback output on Linux/x64 to the 6 canonical stems", async () => {
		await withTempCacheDir(async (cacheDir) => {
			const calls: CommandSpec[] = [];

			const runner: CommandRunner = async (spec) => {
				calls.push(spec);
				const outIdx = spec.args.indexOf("-o");
				const outDir = spec.args[outIdx + 1];
				assert.ok(outDir !== undefined);

				const nested = path.join(outDir, "htdemucs_6s", "source");
				await mkdir(nested, { recursive: true });

				for (const stem of CANONICAL_STEMS) {
					await writeFile(path.join(nested, `${stem}.wav`), `stem-${stem}`);
				}

				return { exitCode: 0, stdout: "", stderr: "" };
			};

			const result = await separateStems({
				cacheDir,
				sourceKey: "yt-fallbackTest1",
				backend: "demucs",
				platformInfo: LINUX_X64,
				runner,
			});

			assert.equal(result.backend, "demucs");
			assert.equal(result.model, "htdemucs_6s");

			const firstCall = calls[0];
			assert.ok(firstCall !== undefined);
			assert.equal(firstCall.command, "uvx");
			assert.equal(firstCall.args[0], "demucs");
			assert.ok(!firstCall.args.includes("-d"));

			for (const stem of CANONICAL_STEMS) {
				assert.ok(result.stems[stem].endsWith(path.join("stems", `${stem}.wav`)));
			}
		});
	});

	it("runs demucs on the CPU on macOS, where htdemucs_6s fails on MPS", async () => {
		await withTempCacheDir(async (cacheDir) => {
			const calls: CommandSpec[] = [];

			const runner: CommandRunner = async (spec) => {
				calls.push(spec);
				const outDir = spec.args[spec.args.indexOf("-o") + 1] ?? "";

				for (const stem of CANONICAL_STEMS) {
					await writeFile(path.join(outDir, `${stem}.wav`), `stem-${stem}`);
				}

				return { exitCode: 0, stdout: "", stderr: "" };
			};

			await separateStems({
				cacheDir,
				sourceKey: "yt-demucsCpu01",
				backend: "demucs",
				platformInfo: APPLE_SILICON,
				useUvx: false,
				runner,
			});

			assert.equal(calls[0]?.command, "demucs");
			assert.deepEqual(calls[0].args.slice(0, 2), ["-d", "cpu"]);
		});
	});

	it("wires server and worker harnesses cleanly", async () => {
		await withTempCacheDir(async (cacheDir) => {
			const runner: CommandRunner = async () =>
				await Promise.resolve({ exitCode: 127, stdout: "", stderr: "not found", notFound: true });

			const serverHarness = createTomAudioServerHarness({
				defaultCacheDir: cacheDir,
				runner,
				platformInfo: APPLE_SILICON,
			});

			const workerTools = createTomAudioWorkerTools({
				runner,
				platformInfo: LINUX_X64,
			});

			const serverReport = await serverHarness.checkHealth({ toolIds: ["uv"] });
			const workerReport = await workerTools.checkHealth({ toolIds: ["uv"] });

			assert.equal(serverReport.appleSilicon, true);
			assert.equal(workerReport.appleSilicon, false);
			assert.equal(serverHarness.getCacheLayout("yt-demo123").sourceKey, "yt-demo123");
		});
	});
});

// Transcription with basic-pitch: the uv command Tom Audio runs, how its notes become a draft alphaTex score on the
// recording's beat grid, how failures read, and (when uv is on this machine) a real run on a generated C major scale.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
	type CommandResult,
	type CommandRunner,
	type CommandSpec,
	execCommandRunner,
	type TranscribeRecordingInput,
	TranscriptionFailed,
	transcribeRecording,
	writeWavFile,
} from "../src/index.ts";
import { runTranscription } from "../src/pipeline/learn.ts";

type Note = readonly [number, number, number, number];

function answering(notes: readonly Note[], grid: { beats?: number[]; downbeats?: number[] } = {}) {
	const calls: CommandSpec[] = [];

	const runner: CommandRunner = async (spec) => {
		calls.push(spec);

		const result: CommandResult = {
			exitCode: 0,
			stdout: `${JSON.stringify({
				engine: "basic-pitch 0.4.0",
				source: "guitar",
				coverage: { guitar: 0.92, piano: 0.1 },
				durationSec: 8,
				beatSource: "allin1",
				beats: grid.beats ?? [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4],
				downbeats: grid.downbeats ?? [0, 2, 4],
				notes,
			})}\n`,
			stderr: "Predicting MIDI for …",
		};

		return Promise.resolve(result);
	};

	return { runner, calls };
}

const SONG: TranscribeRecordingInput = {
	audioPath: "/cache/media/yt-x/source.wav",
	stems: { guitar: "/cache/media/yt-x/stems/guitar.wav", piano: "/cache/media/yt-x/stems/piano.wav" },
	beatsPath: "/cache/media/yt-x/beats.json",
	instrument: "any",
	title: 'Say "Hi"',
};

describe("basic-pitch transcription", () => {
	it("runs Tom Audio's script in basic-pitch's pinned uv environment with the stems and allin1 beats", async () => {
		const { runner, calls } = answering([[0, 0.5, 60, 90]]);

		await transcribeRecording(SONG, runner);

		const args = calls[0]?.args ?? [];
		const script = args[args.indexOf("-c") + 1] ?? "";

		assert.equal(calls[0]?.command, "uv");

		assert.deepEqual(args.slice(0, args.indexOf("-c")), [
			"run",
			"--quiet",
			"--no-project",
			"--python",
			"3.11",
			"--with",
			"basic-pitch==0.4.0",
			"--with",
			"setuptools<81",
			"--with",
			"scikit-learn==1.5.1",
			"python",
		]);

		assert.match(script, /from basic_pitch\.inference import predict/u);
		assert.match(script, /onset_threshold=0\.6,\s+frame_threshold=0\.4,\s+minimum_note_length=100/u);

		assert.deepEqual(args.slice(args.indexOf("-c") + 2), [
			"--audio",
			"/cache/media/yt-x/source.wav",
			"--instrument",
			"any",
			"--stem",
			"guitar=/cache/media/yt-x/stems/guitar.wav",
			"--stem",
			"piano=/cache/media/yt-x/stems/piano.wav",
			"--beats-json",
			"/cache/media/yt-x/beats.json",
			"--beat-source",
			"allin1",
		]);

		const take = answering([[0, 0.5, 60, 90]]);

		await transcribeRecording(
			{ audioPath: "/takes/riff.webm", instrument: "guitar", bpm: 90, title: "Take" },
			take.runner,
		);

		const takeArgs = take.calls[0]?.args ?? [];

		assert.deepEqual(takeArgs.slice(takeArgs.indexOf("-c") + 2), [
			"--audio",
			"/takes/riff.webm",
			"--instrument",
			"guitar",
		]);
	});

	it("writes the notes it heard on the recording's bars, folding overtones and ringing decays into the note", async () => {
		const { runner } = answering([
			[0, 0.5, 48, 100],
			[0, 0.5, 60, 95],
			[0.01, 0.4, 67, 50],
			[0.02, 0.4, 72, 45],
			[0.5, 1, 64, 90],
			[1.03, 1.4, 64, 40],
			[1.5, 2.2, 67, 90],
			[2.25, 2.5, 69, 80],
			[3, 4, 71, 90],
		]);

		const result = await transcribeRecording(SONG, runner);

		assert.ok(result !== undefined);
		assert.equal(result.noteCount, 6);
		assert.equal(result.source, "guitar");
		assert.deepEqual(result.coverage, { guitar: 0.92, piano: 0.1 });
		assert.equal(result.beatSource, "allin1");
		assert.equal(result.bpm, 120);
		assert.equal(result.beatsPerBar, 4);
		assert.equal(result.barCount, 2);

		assert.deepEqual(result.syncPoints, [
			{ bar: 1, timeSec: 0 },
			{ bar: 2, timeSec: 2 },
		]);

		assert.equal(
			result.alphaTex,
			'\\title "Say \\"Hi\\"" \\tempo 120 \\ts 4 4 \\instrument 0 \\staff {score} .\n' +
				"(C3 C4).4 E4.2 G4.4 |\n" +
				"r.8 A4.8 r.4 B4.2 |\n",
		);
	});

	it("follows the downbeats allin1 found, starting the bars at the first note's bar", async () => {
		const beats = [1, 2, 3, 4, 5, 6, 7];
		const { runner } = answering([[4.1, 4.9, 62, 90]], { beats, downbeats: [1, 4, 7] });

		const result = await transcribeRecording(SONG, runner);

		assert.equal(result?.beatsPerBar, 3);
		assert.equal(result.bpm, 60);
		assert.deepEqual(result.syncPoints, [{ bar: 1, timeSec: 4 }]);
		assert.match(result.alphaTex, /\\ts 3 4 .*\nD4\.4 r\.2 \|\n$/u);
	});

	it("gives no score when it heard no notes, and says when the uv environment itself failed", async () => {
		assert.equal(await transcribeRecording(SONG, answering([]).runner), undefined);

		const failing =
			(stderr: string, stdout = ""): CommandRunner =>
			async () =>
				Promise.resolve({ exitCode: stdout === "" ? 1 : 0, stdout, stderr });

		await assert.rejects(
			transcribeRecording(SONG, failing("Traceback…\nModuleNotFoundError: No module named 'basic_pitch'")),
			(error: Error) => error instanceof TranscriptionFailed && error.setup,
		);

		await assert.rejects(
			transcribeRecording(SONG, failing("Traceback…\nsoundfile.LibsndfileError: Format not recognised")),
			(error: Error) =>
				error instanceof TranscriptionFailed && !error.setup && error.message.includes("Format not recognised"),
		);

		await assert.rejects(transcribeRecording(SONG, failing("", "not json\n")), /basic-pitch printed no result/u);
	});

	describe("inside the learn pipeline", () => {
		const bin = mkdtempSync(join(tmpdir(), "tom-audio-uv-"));
		const previousPath = process.env["PATH"];

		after(async () => {
			process.env["PATH"] = previousPath;
			await rm(bin, { recursive: true, force: true });
		});

		it("reports a missing uv or a broken basic-pitch environment as unavailable, with its install hint", async () => {
			process.env["PATH"] = join(bin, "empty");

			const missing = await runTranscription(SONG, new AbortController().signal);

			assert.deepEqual(
				{ ...missing, installHint: undefined },
				{
					ok: false,
					unavailable: true,
					message: "uv was not found on this machine's PATH",
					tool: "uv",
					installHint: undefined,
				},
			);

			writeFileSync(
				join(bin, "uv"),
				"#!/bin/sh\necho \"ModuleNotFoundError: No module named 'resampy'\" >&2\nexit 1\n",
			);

			chmodSync(join(bin, "uv"), 0o755);
			process.env["PATH"] = bin;

			const broken = await runTranscription(SONG, new AbortController().signal);

			assert.equal(broken.ok, false);
			assert.ok(!broken.ok);
			assert.equal(broken.unavailable, true);
			assert.equal(broken.tool, "basic-pitch");
			assert.match(broken.message, /resampy/u);
			assert.match(broken.installHint ?? "", /^uv run --no-project .*basic-pitch==0\.4\.0/u);
		});
	});
});

function hasUv(): boolean {
	try {
		execFileSync("uv", ["--version"], { stdio: "ignore" });

		return true;
	} catch {
		return false;
	}
}

describe("basic-pitch on this machine", { skip: hasUv() ? false : "needs uv" }, () => {
	const dir = mkdtempSync(join(tmpdir(), "tom-audio-scale-"));

	after(async () => rm(dir, { recursive: true, force: true }));

	it("hears a plucked C major scale note for note, on the beat", { timeout: 900_000 }, async () => {
		const rate = 22_050;
		const samples = new Float64Array(rate * 5);
		const scale = [60, 62, 64, 65, 67, 69, 71, 72];

		scale.forEach((midi, index) => {
			const hz = 440 * 2 ** ((midi - 69) / 12);
			const start = Math.round(index * 0.5 * rate);

			for (let i = 0; i < rate * 0.45 && start + i < samples.length; i += 1) {
				const t = i / rate;
				const tone = Math.sin(2 * Math.PI * hz * t) + 0.3 * Math.sin(4 * Math.PI * hz * t);

				samples[start + i] = 0.25 * tone * Math.exp(-4 * t) * Math.min(1, t / 0.004);
			}
		});

		const audioPath = join(dir, "scale.wav");

		await writeWavFile(audioPath, { sampleRate: rate, channelData: [samples] });

		const result = await transcribeRecording(
			{ audioPath, instrument: "piano", bpm: 120, title: "Scale" },
			execCommandRunner,
		);

		assert.ok(result !== undefined);

		assert.deepEqual(
			result.notes.map(({ midi }) => midi),
			scale,
		);

		assert.match(result.alphaTex, /\nC4\.4 D4\.4 E4\.4 F4\.4 \|\nG4\.4 A4\.4 B4\.4 C5\.4 \|\n$/u);
	});
});

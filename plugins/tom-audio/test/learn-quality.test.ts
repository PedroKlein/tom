// What makes a learned draft better than basic-pitch on allin1's beats: beat_this's beat grid, dropping the talking
// before and after the music, and the key and tuning the notes tell.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { BeatTrackingSetupFailed, parseBeatGrid, trackBeats } from "../src/pipeline/beats.ts";
import { getMediaCacheLayout } from "../src/pipeline/cache.ts";
import type { CommandResult, CommandRunner, CommandSpec } from "../src/runner.ts";
import { estimateKey, estimateTuning, musicSpan } from "../src/transcription/estimate.ts";
import type { TranscribedNote } from "../src/transcription/index.ts";
import { transcribeRecording } from "../src/transcription/index.ts";

const BEAT = 0.4;

const note = (startSec: number, midi: number, lengthSec = 0.3): TranscribedNote => ({
	startSec,
	endSec: startSec + lengthSec,
	midi,
	velocity: 90,
});

function runnerAnswering(stdout: string, exitCode = 0, stderr = ""): { runner: CommandRunner; calls: CommandSpec[] } {
	const calls: CommandSpec[] = [];

	return {
		calls,
		runner: async (spec) => {
			calls.push(spec);

			return Promise.resolve({ exitCode, stdout, stderr } satisfies CommandResult);
		},
	};
}

describe("beat_this beat grid", () => {
	const cacheDir = mkdtempSync(join(tmpdir(), "tom-audio-beats-"));

	after(async () => {
		await rm(cacheDir, { recursive: true, force: true });
	});

	it("reads beat_this's beats and downbeats, and its tempo from the median beat", () => {
		const grid = parseBeatGrid({ beats: [1.2, 0.4, 0.8, 1.6, 2.0, 2.5], downbeats: [1.6, 0.0] });

		assert.deepEqual(grid.beats, [0.4, 0.8, 1.2, 1.6, 2.0, 2.5]);
		assert.deepEqual(grid.downbeats, [0, 1.6]);
		assert.equal(grid.bpm, 150);
		assert.throws(() => parseBeatGrid({ beats: [0, 1], downbeats: [] }), /too few/u);
		assert.throws(() => parseBeatGrid({ beats: [0, -1, 2, 3], downbeats: [] }), /list of times/u);
	});

	it("runs beat_this in its pinned uv environment on the mix once, then reads the cached grid", async () => {
		const answer = { beats: [0.5, 0.9, 1.3, 1.7, 2.1], downbeats: [0.5, 2.1] };
		const { runner, calls } = runnerAnswering(`loading…\n${JSON.stringify(answer)}\n`);
		const layout = getMediaCacheLayout(cacheDir, "yt-abc123");

		const first = await trackBeats({ cacheDir, sourceKey: "yt-abc123", runner });

		assert.equal(first.cached, false);
		assert.equal(first.beatsPath, layout.beatGridPath);
		const call = calls.at(0);

		assert.ok(call !== undefined);
		assert.equal(call.command, "uv");

		assert.deepEqual(call.args.slice(0, 13), [
			"run",
			"--quiet",
			"--no-project",
			"--python",
			"3.11",
			"--with",
			"beat-this==1.1.0",
			"--with",
			"torch==2.7.1",
			"--with",
			"torchaudio==2.7.1",
			"--with",
			"soundfile==0.13.1",
		]);

		assert.equal(call.args.at(-1), layout.sourceAudioPath);
		assert.deepEqual(JSON.parse(readFileSync(layout.beatGridPath, "utf8")), answer);

		const again = await trackBeats({ cacheDir, sourceKey: "yt-abc123", runner });

		assert.equal(again.cached, true);
		assert.equal(calls.length, 1);
		assert.equal(again.bpm, 150);
	});

	it("says beat_this couldn't be set up when uv can't fetch it, so the run falls back to allin1's beats", async () => {
		const { runner } = runnerAnswering("", 1, "error: Failed to fetch: `https://pypi.org/simple/beat-this/`");

		await assert.rejects(trackBeats({ cacheDir, sourceKey: "yt-offline", runner }), BeatTrackingSetupFailed);
		assert.ok(!existsSync(getMediaCacheLayout(cacheDir, "yt-offline").beatGridPath));
	});
});

describe("where the music plays", () => {
	it("starts at the first two loud seconds and ends after the last, ignoring quieter talking around them", () => {
		const level = [
			...Array.from({ length: 60 }, (_, i) => (i % 7 === 0 ? -70 : -42)),
			...Array.from({ length: 1100 }, (_, i) => (i % 50 === 0 ? -35 : -20)),
			...Array.from({ length: 40 }, () => -45),
		];

		assert.deepEqual(musicSpan(level, 0.1), { startSec: 5.8, endSec: 116.2 });
		assert.equal(musicSpan([], 0.1), undefined);
	});

	it("drops notes heard in the talking before the music and lays bar 1 on the first downbeat of the music", async () => {
		const talking = [note(0.6, 52), note(1.1, 57), note(2.3, 50), note(3.4, 55)];
		const music = Array.from({ length: 16 }, (_, i) => note(6.6 + i * BEAT, [40, 52, 55, 59][i % 4] ?? 40));
		const beats = [0.1, 0.5, 1.2, 1.6, 2.2, 3.1, 3.5, ...Array.from({ length: 20 }, (_, i) => 6.6 + i * BEAT)];

		const { runner, calls } = runnerAnswering(
			JSON.stringify({
				engine: "basic-pitch 0.4.0",
				source: "guitar",
				coverage: { guitar: 0.9 },
				durationSec: 15,
				beatSource: "beat_this",
				beats,
				downbeats: [0.1, 1.6, 6.6, 8.2, 9.8, 11.4, 13.0],
				levelDb: [...Array.from({ length: 64 }, () => -40), ...Array.from({ length: 80 }, () => -18)],
				notes: [...talking, ...music].map((n) => [n.startSec, n.endSec, n.midi, n.velocity]),
			}),
		);

		const result = await transcribeRecording(
			{
				audioPath: "/cache/media/yt-x/source.wav",
				beatsPath: "/cache/media/yt-x/beat-grid.json",
				instrument: "any",
				title: "Span",
			},
			runner,
		);

		const args = calls[0]?.args ?? [];

		assert.deepEqual(args.slice(args.indexOf("--beats-json")), [
			"--beats-json",
			"/cache/media/yt-x/beat-grid.json",
			"--beat-source",
			"beat_this",
		]);

		assert.ok(result !== undefined);
		assert.equal(result.beatSource, "beat_this");
		assert.deepEqual(result.musicSpan, { startSec: 6.2, endSec: 14.4 });
		assert.equal(result.noteCount, 16);
		assert.equal(result.bpm, 150);
		assert.equal(result.beatsPerBar, 4);
		assert.equal(result.barCount, 4);
		assert.deepEqual(result.syncPoints[0], { bar: 1, timeSec: 6.6 });
		assert.match(result.alphaTex, /\\tempo 150 \\ts 4 4/u);
		assert.equal(result.alphaTex.split("\n")[1], "E2.4 E3.4 G3.4 B3.4 |");
	});
});

describe("key and tuning from the notes", () => {
	const phrase = (pitches: readonly number[]): TranscribedNote[] => pitches.map((midi, i) => note(i * BEAT, midi));

	it("names the key whose profile matches the pitches' weight", () => {
		assert.equal(estimateKey(phrase([40, 52, 55, 59, 64, 59, 55, 52, 47, 54, 59, 62, 40, 55, 52, 43]))?.key, "Em");
		assert.equal(estimateKey(phrase([48, 60, 64, 67, 65, 62, 59, 55, 48, 64, 67, 72, 53, 57, 60, 48]))?.key, "C");
		assert.equal(estimateKey([]), undefined);
	});

	it("hears a dropped or lowered sixth string in the lowest notes, and otherwise assumes standard tuning", () => {
		assert.deepEqual(estimateTuning(phrase([38, 50, 57, 62, 38, 50, 57, 62, 38, 45])), {
			tuning: "E4 B3 G3 D3 A2 D2",
			heard: true,
		});

		assert.deepEqual(estimateTuning(phrase([39, 51, 58, 63, 39, 51, 58, 63, 39, 46])), {
			tuning: "Eb4 Bb3 Gb3 Db3 Ab2 Eb2",
			heard: true,
		});

		assert.deepEqual(estimateTuning(phrase([40, 52, 55, 60, 64, 40, 52, 55, 60, 64])), {
			tuning: "E4 B3 G3 D3 A2 E2",
			heard: false,
		});

		assert.equal(estimateTuning(phrase([28, 33, 35, 40, 28, 33, 45, 52])), undefined);
	});
});

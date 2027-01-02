// Aligning a written score to a recording: the uv command, how failures read, and (when uv is on this machine) a real
// alignment of a short melody to a generated take played slower, after silence, with a held note stretched.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { type CommandRunner, type CommandSpec, execCommandRunner, writeWavFile } from "../src/index.ts";
import { AlignmentFailed, alignScoreToRecording } from "../src/transcription/align.ts";

const NOTES = [
	{ q: 0, pitch: 64 },
	{ q: 1, pitch: 67 },
	{ q: 2, pitch: 71 },
	{ q: 3, pitch: 72 },
	{ q: 4, pitch: 69 },
	{ q: 6, pitch: 65 },
	{ q: 7, pitch: 60 },
	{ q: 8, pitch: 62 },
	{ q: 9, pitch: 59 },
	{ q: 10, pitch: 64 },
	{ q: 11, pitch: 57 },
];

function answering(stdout: string, exitCode = 0, stderr = ""): { runner: CommandRunner; calls: CommandSpec[] } {
	const calls: CommandSpec[] = [];

	return {
		calls,
		runner: async (spec) => {
			calls.push(spec);

			return Promise.resolve({ exitCode, stdout, stderr });
		},
	};
}

describe("score alignment", () => {
	it("runs its script in librosa's pinned uv environment with the score as JSON", async () => {
		const { runner, calls } = answering(
			`align: done\n${JSON.stringify({
				engine: "librosa",
				quarterTimes: [{ quarter: 0, timeSec: 1.2 }],
				onsetErrorMs: { median: 10, p90: 20, within50: 1, within100: 1 },
			})}\n`,
		);

		const alignment = await alignScoreToRecording(
			{ audioPath: "/cache/media/yt-x/source.wav", notes: NOTES, bpm: 120, endQuarter: 12 },
			runner,
		);

		const args = calls[0]?.args ?? [];

		assert.equal(calls[0]?.command, "uv");

		assert.deepEqual(args.slice(0, args.indexOf("-c")), [
			"run",
			"--quiet",
			"--no-project",
			"--python",
			"3.11",
			"--with",
			"librosa==0.11.0",
			"python",
		]);

		assert.deepEqual(JSON.parse(args.at(-1) ?? ""), {
			audioPath: "/cache/media/yt-x/source.wav",
			notes: NOTES,
			bpm: 120,
			endQuarter: 12,
		});

		assert.deepEqual(alignment.quarterTimes, [{ quarter: 0, timeSec: 1.2 }]);
	});

	it("refuses a score without notes and explains a failed or silent run", async () => {
		const unused = answering("");

		await assert.rejects(
			alignScoreToRecording({ audioPath: "/a.wav", notes: [], bpm: 120, endQuarter: 4 }, unused.runner),
			AlignmentFailed,
		);

		assert.equal(unused.calls.length, 0);

		await assert.rejects(
			alignScoreToRecording(
				{ audioPath: "/a.wav", notes: NOTES, bpm: 120, endQuarter: 12 },
				answering("", 1, "ValueError: No audible music in the alignment span").runner,
			),
			/exit 1\): ValueError: No audible music/u,
		);

		await assert.rejects(
			alignScoreToRecording(
				{ audioPath: "/a.wav", notes: NOTES, bpm: 120, endQuarter: 12 },
				answering('{"engine":"x"}').runner,
			),
			/missing fields/u,
		);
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

describe("score alignment on this machine", { skip: hasUv() ? false : "needs uv" }, () => {
	const dir = mkdtempSync(join(tmpdir(), "tom-audio-align-"));

	after(async () => rm(dir, { recursive: true, force: true }));

	it("finds each note of a slower, late take of the score within 50 ms", { timeout: 600_000 }, async () => {
		const rate = 22_050;
		const leadSec = 2;
		const playedSpq = 0.6;
		const stretchFrom = 4;
		const stretchSec = 0.5;
		const truth = (q: number): number => leadSec + q * playedSpq + (q > stretchFrom ? stretchSec : 0);
		const samples = new Float64Array(Math.ceil((truth(12) + 1) * rate));

		for (const note of NOTES) {
			const hz = 440 * 2 ** ((note.pitch - 69) / 12);
			const start = Math.round(truth(note.q) * rate);

			for (let i = 0; i < rate * 2 && start + i < samples.length; i += 1) {
				const t = i / rate;
				const tone = Math.sin(2 * Math.PI * hz * t) + 0.4 * Math.sin(4 * Math.PI * hz * t);

				samples[start + i] = (samples[start + i] ?? 0) + 0.25 * tone * Math.exp(-3 * t) * Math.min(1, t / 0.004);
			}
		}

		const audioPath = join(dir, "take.wav");

		await writeWavFile(audioPath, { sampleRate: rate, channelData: [samples] });

		const alignment = await alignScoreToRecording(
			{ audioPath, notes: NOTES, bpm: 120, endQuarter: 12 },
			execCommandRunner,
		);

		for (const note of NOTES) {
			const point = alignment.quarterTimes.find(({ quarter }) => quarter === note.q);

			assert.ok(point !== undefined, `quarter ${String(note.q)} is aligned`);

			assert.ok(
				Math.abs(point.timeSec - truth(note.q)) < 0.05,
				`quarter ${String(note.q)}: ${String(point.timeSec)}`,
			);
		}

		assert.ok(alignment.onsetErrorMs.within50 === 1);
	});
});

import type { CommandRunner } from "../runner.ts";
import { ALIGN_PYTHON_SCRIPT } from "./align-script.ts";

// librosa 0.11 needs numba, whose wheels stop before Python 3.14.
const LIBROSA_UV_ARGS = ["--python", "3.11", "--with", "librosa==0.11.0"] as const;

export interface ScoreNoteAtQuarter {
	/** Onset in quarter notes from the start of the score. */
	readonly q: number;
	readonly pitch: number;
}

export interface AlignScoreInput {
	readonly audioPath: string;
	readonly notes: readonly ScoreNoteAtQuarter[];
	/** The score's written tempo, only the rough time scale the alignment starts from. */
	readonly bpm: number;
	readonly endQuarter: number;
	readonly musicSpan?: { readonly startSec: number; readonly endSec: number } | undefined;
}

export interface QuarterTime {
	readonly quarter: number;
	readonly timeSec: number;
}

export interface ScoreAlignment {
	readonly engine: string;
	/** Every whole quarter and every note onset of the score, with its time in the recording (never decreasing). */
	readonly quarterTimes: readonly QuarterTime[];
	/** How far the aligned score onsets land from the onsets heard in the recording. */
	readonly onsetErrorMs: {
		readonly median: number;
		readonly p90: number;
		readonly within50: number;
		readonly within100: number;
	};
}

export class AlignmentFailed extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function parseAlignment(stdout: string): ScoreAlignment {
	const line = stdout.trim().split("\n").at(-1) ?? "";
	let parsed: unknown;

	try {
		parsed = JSON.parse(line);
	} catch {
		throw new AlignmentFailed(`alignment printed no result: ${line.slice(0, 300)}`);
	}

	if (
		!isRecord(parsed) ||
		typeof parsed["engine"] !== "string" ||
		!Array.isArray(parsed["quarterTimes"]) ||
		!parsed["quarterTimes"].every(
			(point) => isRecord(point) && typeof point["quarter"] === "number" && typeof point["timeSec"] === "number",
		) ||
		!isRecord(parsed["onsetErrorMs"])
	) {
		throw new AlignmentFailed("alignment's result is missing fields");
	}

	return parsed as unknown as ScoreAlignment;
}

// Aligns a written score to a recording of it: a plucked-tone rendering of the score's notes is matched to the recording
// with chroma-and-onset DTW, and each note onset snaps to a heard onset within 70 ms. Measured on a 72-bar solo guitar
// recording against its human tab, the score's onsets land a median of 21 ms from the heard ones (75% within 50 ms),
// in about 7 s and 2.4 GB: the DTW works on at most 8191 frames a side.
export async function alignScoreToRecording(input: AlignScoreInput, runner: CommandRunner): Promise<ScoreAlignment> {
	if (input.notes.length === 0 || !(input.bpm > 0) || !(input.endQuarter > 0)) {
		throw new AlignmentFailed("The score has no notes to align");
	}

	const spec = {
		audioPath: input.audioPath,
		notes: input.notes.map(({ q, pitch }) => ({ q, pitch })),
		bpm: input.bpm,
		endQuarter: input.endQuarter,
		...(input.musicSpan === undefined ? {} : { musicSpan: input.musicSpan }),
	};

	const result = await runner({
		command: "uv",
		args: [
			"run",
			"--quiet",
			"--no-project",
			...LIBROSA_UV_ARGS,
			"python",
			"-c",
			ALIGN_PYTHON_SCRIPT,
			JSON.stringify(spec),
		],
		timeoutMs: 600_000,
	});

	if (result.exitCode !== 0) {
		const stderr = result.stderr.trim();

		throw new AlignmentFailed(
			`alignment failed (exit ${String(result.exitCode)}): ${stderr.length > 1200 ? `…${stderr.slice(-1200)}` : stderr}`,
		);
	}

	return parseAlignment(result.stdout);
}

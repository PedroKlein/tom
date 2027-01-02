import { BASIC_PITCH_UV_ARGS } from "../health/registry.ts";
import type { CommandRunner } from "../runner.ts";
import { type BeatGrid, cleanNotes, notesToScore, type TranscribedNote, type TranscribedScore } from "./score.ts";
import { TRANSCRIBE_PYTHON_SCRIPT } from "./script.ts";

export type TranscriptionInstrument = "guitar" | "piano" | "bass" | "any";

const PROGRAM: Readonly<Record<TranscriptionInstrument, number>> = { guitar: 24, piano: 0, bass: 32, any: 0 };

export interface TranscribeRecordingInput {
	readonly audioPath: string;
	readonly stems?: Readonly<Record<string, string>> | undefined;
	readonly beatsPath?: string | undefined;
	readonly instrument: TranscriptionInstrument;
	readonly bpm?: number | undefined;
	readonly title: string;
}

export interface RecordingTranscription extends TranscribedScore {
	readonly engine: string;
	readonly source: string;
	readonly coverage: Readonly<Record<string, number>>;
	readonly durationSec: number;
	readonly elapsedSec: number;
	readonly beatSource: "allin1" | "librosa" | "stated" | "steady";
	readonly noteCount: number;
	readonly notes: readonly TranscribedNote[];
}

export class TranscriptionFailed extends Error {
	readonly setup: boolean;

	constructor(message: string, setup: boolean) {
		super(message);
		this.setup = setup;
	}
}

interface TranscriptionRun {
	readonly command: string;
	readonly args: readonly string[];
	readonly timeoutMs: number;
}

function transcriptionCommand(input: TranscribeRecordingInput): TranscriptionRun {
	const range = input.instrument;

	return {
		command: "uv",
		args: [
			"run",
			"--quiet",
			"--no-project",
			...BASIC_PITCH_UV_ARGS,
			"python",
			"-c",
			TRANSCRIBE_PYTHON_SCRIPT,
			"--audio",
			input.audioPath,
			"--instrument",
			range,
			...Object.entries(input.stems ?? {}).flatMap(([name, path]) => ["--stem", `${name}=${path}`]),
			...(input.beatsPath === undefined || input.bpm !== undefined ? [] : ["--beats-json", input.beatsPath]),
		],
		timeoutMs: 900_000,
	};
}

interface ScriptOutput {
	readonly engine: string;
	readonly source: string;
	readonly coverage: Record<string, number>;
	readonly durationSec: number;
	readonly beatSource: "allin1" | "librosa";
	readonly beats: number[];
	readonly downbeats: number[];
	readonly notes: [number, number, number, number][];
}

function isNumbers(value: unknown): value is number[] {
	return Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isFinite(item));
}

function parseOutput(stdout: string): ScriptOutput {
	const line = stdout.trim().split("\n").at(-1) ?? "";
	let parsed: Partial<ScriptOutput>;

	try {
		parsed = JSON.parse(line) as Partial<ScriptOutput>;
	} catch {
		throw new TranscriptionFailed(`basic-pitch printed no result: ${line.slice(0, 300)}`, false);
	}

	if (
		typeof parsed.engine !== "string" ||
		typeof parsed.source !== "string" ||
		typeof parsed.durationSec !== "number" ||
		!isNumbers(parsed.beats) ||
		!isNumbers(parsed.downbeats) ||
		!Array.isArray(parsed.notes) ||
		!(parsed.notes as unknown[]).every((note) => isNumbers(note) && note.length === 4)
	) {
		throw new TranscriptionFailed("basic-pitch's result is missing fields", false);
	}

	return { coverage: {}, beatSource: "librosa", ...parsed } as ScriptOutput;
}

const SETUP_ERRORS = /ModuleNotFoundError|No solution found|Failed to (download|fetch|build)|No interpreter found/;

function readTranscription(
	input: TranscribeRecordingInput,
	result: { readonly exitCode: number; readonly stdout: string; readonly stderr: string },
	elapsedSec: number,
): RecordingTranscription | undefined {
	if (result.exitCode !== 0) {
		const stderr = result.stderr.trim();

		throw new TranscriptionFailed(
			`basic-pitch failed (exit ${String(result.exitCode)}): ${stderr.length > 1200 ? `…${stderr.slice(-1200)}` : stderr}`,
			SETUP_ERRORS.test(stderr),
		);
	}

	const output = parseOutput(result.stdout);

	const notes = cleanNotes(
		output.notes.map(([startSec, endSec, midi, velocity]) => ({ startSec, endSec, midi, velocity })),
	);

	const grid: BeatGrid = { beats: output.beats, downbeats: output.downbeats };
	const score = notesToScore(notes, grid, { title: input.title, bpm: input.bpm, program: PROGRAM[input.instrument] });

	if (score === undefined) {
		return undefined;
	}

	let beatSource: RecordingTranscription["beatSource"] = output.beatSource;

	if (input.bpm !== undefined) {
		beatSource = "stated";
	} else if (output.beats.length < 4) {
		beatSource = "steady";
	}

	return {
		...score,
		engine: output.engine,
		source: output.source,
		coverage: output.coverage,
		durationSec: output.durationSec,
		elapsedSec: Number(elapsedSec.toFixed(1)),
		beatSource,
		noteCount: notes.length,
		notes,
	};
}

export async function transcribeRecording(
	input: TranscribeRecordingInput,
	runner: CommandRunner,
): Promise<RecordingTranscription | undefined> {
	const startedAt = performance.now();
	const result = await runner(transcriptionCommand(input));

	return readTranscription(input, result, (performance.now() - startedAt) / 1000);
}

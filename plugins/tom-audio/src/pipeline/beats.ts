import { fileExists, readJsonIfExists, writeJsonAtomic } from "../fs-utils.ts";
import { BEAT_THIS_UV_ARGS } from "../health/registry.ts";
import type { CommandRunner } from "../runner.ts";
import { ensureMediaCacheDirs, getMediaCacheLayout } from "./cache.ts";

// Runs inside `uv run` with beat_this's pins. beat_this reads the whole mix: on a solo guitar it found the beats of the
// mix better than those of the guitar stem (beat F 0.88 against 0.81), and allin1 read the same song at half tempo.
const BEAT_THIS_SCRIPT = `
import contextlib, json, sys
with contextlib.redirect_stdout(sys.stderr):
    from beat_this.inference import File2Beats
    beats, downbeats = File2Beats(checkpoint_path="final0", device="cpu", dbn=False)(sys.argv[1])
print(json.dumps({"beats": [round(float(t), 3) for t in beats], "downbeats": [round(float(t), 3) for t in downbeats]}))
`;

export interface BeatGridResult {
	readonly cached: boolean;
	readonly beatsPath: string;
	readonly beats: readonly number[];
	readonly downbeats: readonly number[];
	readonly bpm: number;
}

export class BeatTrackingSetupFailed extends Error {}

const SETUP_ERRORS = /ModuleNotFoundError|No solution found|Failed to (download|fetch|build)|No interpreter found/;

function times(value: unknown, field: string): number[] {
	if (!Array.isArray(value) || !value.every((t) => typeof t === "number" && Number.isFinite(t) && t >= 0)) {
		throw new Error(`beat_this's "${field}" must be a list of times`);
	}

	return [...(value as number[])].sort((a, b) => a - b);
}

function median(values: readonly number[]): number | undefined {
	const sorted = [...values].sort((a, b) => a - b);

	return sorted.length === 0 ? undefined : sorted[Math.floor(sorted.length / 2)];
}

export function parseBeatGrid(raw: unknown): Omit<BeatGridResult, "cached" | "beatsPath"> {
	if (typeof raw !== "object" || raw === null) {
		throw new Error("beat_this printed no beat grid");
	}

	const record = raw as Record<string, unknown>;
	const beats = times(record["beats"], "beats");
	const downbeats = times(record["downbeats"], "downbeats");

	if (beats.length < 4) {
		throw new Error(`beat_this found ${String(beats.length)} beats: too few to lay out bars`);
	}

	const gaps = beats.slice(1).map((beat, index) => beat - (beats[index] ?? 0));

	return {
		beats,
		downbeats,
		bpm: Math.round((60 / (median(gaps) ?? 0.5)) * 10) / 10,
	};
}

export async function trackBeats(options: {
	readonly cacheDir: string;
	readonly sourceKey: string;
	readonly runner: CommandRunner;
}): Promise<BeatGridResult> {
	const layout = getMediaCacheLayout(options.cacheDir, options.sourceKey);

	if (await fileExists(layout.beatGridPath)) {
		return {
			...parseBeatGrid(await readJsonIfExists(layout.beatGridPath)),
			cached: true,
			beatsPath: layout.beatGridPath,
		};
	}

	await ensureMediaCacheDirs(layout);

	const result = await options.runner({
		command: "uv",
		args: [
			"run",
			"--quiet",
			"--no-project",
			...BEAT_THIS_UV_ARGS,
			"python",
			"-c",
			BEAT_THIS_SCRIPT,
			layout.sourceAudioPath,
		],
		timeoutMs: 900_000,
	});

	if (result.exitCode !== 0) {
		const stderr = result.stderr.trim().slice(-1200);

		if (SETUP_ERRORS.test(stderr)) {
			throw new BeatTrackingSetupFailed(`beat_this could not be set up: ${stderr}`);
		}

		throw new Error(`beat_this failed (exit ${String(result.exitCode)}): ${stderr}`);
	}

	let raw: unknown;

	try {
		raw = JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "");
	} catch {
		throw new Error(`beat_this printed no result: ${result.stdout.slice(0, 300)}`);
	}

	const grid = parseBeatGrid(raw);

	await writeJsonAtomic(layout.beatGridPath, { beats: grid.beats, downbeats: grid.downbeats });

	return { ...grid, cached: false, beatsPath: layout.beatGridPath };
}

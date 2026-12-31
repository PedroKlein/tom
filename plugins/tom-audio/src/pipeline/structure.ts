import path from "node:path";
import { fileExists, readJsonIfExists, resolveInsideDir, writeJsonAtomic } from "../fs-utils.ts";
import { ALLIN1_BUILD_ENV, ALLIN1_UV_ARGS } from "../health/registry.ts";
import { type CommandSpec, execCommandRunner } from "../runner.ts";
import { ensureMediaCacheDirs, getMediaCacheLayout, readManifest, updateManifest } from "./cache.ts";
import type {
	AnalyzeStructureOptions,
	MusicalSection,
	NormalizedSectionLabel,
	StructureAnalysisData,
	StructureAnalysisResult,
} from "./types.ts";

const SECTION_LABEL_MAP: Readonly<Record<string, NormalizedSectionLabel>> = {
	intro: "Intro",
	verse: "Verse",
	"pre-chorus": "Pre-Chorus",
	prechorus: "Pre-Chorus",
	chorus: "Chorus",
	bridge: "Bridge",
	solo: "Solo",
	inst: "Instrumental",
	instrumental: "Instrumental",
	break: "Break",
	outro: "Outro",
};

const BOUNDARY_LABELS = new Set(["start", "end"]);

export function normalizeSectionLabel(rawLabel: string): string {
	const cleaned = rawLabel.trim();

	if (cleaned.length === 0) {
		return "Section";
	}

	const mapped = SECTION_LABEL_MAP[cleaned.toLowerCase()];

	if (mapped !== undefined) {
		return mapped;
	}

	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function parseTimestampArray(value: unknown, fieldName: string): readonly number[] {
	if (!Array.isArray(value)) {
		throw new Error(`allin1 output "${fieldName}" must be an array`);
	}

	const numbers: number[] = [];

	for (const item of value) {
		if (typeof item !== "number" || !Number.isFinite(item) || item < 0) {
			throw new Error(`allin1 output "${fieldName}" contains invalid timestamp: ${String(item)}`);
		}

		numbers.push(item);
	}

	return numbers.sort((a, b) => a - b);
}

function parseBeatPositions(value: unknown): readonly number[] | undefined {
	if (value === undefined) {
		return undefined;
	}

	if (!Array.isArray(value)) {
		throw new Error('allin1 output "beat_positions" must be an array when present');
	}

	const positions: number[] = [];

	for (const item of value) {
		if (typeof item !== "number" || !Number.isInteger(item) || item < 1) {
			throw new Error(`allin1 output "beat_positions" contains invalid value: ${String(item)}`);
		}

		positions.push(item);
	}

	return positions;
}

function parseSegments(value: unknown): readonly MusicalSection[] {
	if (!Array.isArray(value)) {
		throw new Error('allin1 output "segments" must be an array');
	}

	const sections: MusicalSection[] = [];

	for (const item of value) {
		if (typeof item !== "object" || item === null) {
			throw new Error('allin1 output "segments" contains a non-object entry');
		}

		const seg = item as Record<string, unknown>;
		const rawLabel = typeof seg["label"] === "string" ? seg["label"].trim() : "";
		const startSec = seg["start"];
		const endSec = seg["end"];

		if (
			typeof startSec !== "number" ||
			!Number.isFinite(startSec) ||
			startSec < 0 ||
			typeof endSec !== "number" ||
			!Number.isFinite(endSec) ||
			endSec < startSec
		) {
			throw new Error(`allin1 segment has invalid start/end range: ${String(startSec)}..${String(endSec)}`);
		}

		if (BOUNDARY_LABELS.has(rawLabel.toLowerCase()) && endSec === startSec) {
			continue;
		}

		if (endSec === startSec) {
			continue;
		}

		sections.push({
			label: normalizeSectionLabel(rawLabel),
			rawLabel,
			startSec,
			endSec,
		});
	}

	return sections.sort((a, b) => a.startSec - b.startSec);
}

export function parseAllin1Output(raw: unknown): StructureAnalysisData {
	if (typeof raw !== "object" || raw === null) {
		throw new Error("allin1 output must be a JSON object");
	}

	const record = raw as Record<string, unknown>;
	const bpm = record["bpm"];

	if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0) {
		throw new Error(`allin1 output "bpm" must be a positive finite number, received ${String(bpm)}`);
	}

	const beats = parseTimestampArray(record["beats"], "beats");
	const downbeats = parseTimestampArray(record["downbeats"], "downbeats");
	const beatPositions = parseBeatPositions(record["beat_positions"]);
	const sections = parseSegments(record["segments"]);

	return {
		bpm,
		beats,
		downbeats,
		beatPositions,
		sections,
	};
}

function buildAllin1Command(audioPath: string, outDir: string, useUvx: boolean): CommandSpec {
	const args = ["--out-dir", outDir, audioPath];

	if (useUvx) {
		return {
			command: "uvx",
			args: ["--from", "allin1", ...ALLIN1_UV_ARGS, "allin1", ...args],
			env: ALLIN1_BUILD_ENV,
			timeoutMs: 600_000,
		};
	}

	return {
		command: "allin1",
		args,
		timeoutMs: 600_000,
	};
}

export async function analyzeStructure(options: AnalyzeStructureOptions): Promise<StructureAnalysisResult> {
	const runner = options.runner ?? execCommandRunner;
	const useUvx = options.useUvx ?? true;
	const force = options.force ?? false;
	const layout = getMediaCacheLayout(options.cacheDir, options.sourceKey);
	const audioPath = options.audioPath ?? layout.sourceAudioPath;

	if (!force) {
		const manifest = await readManifest(layout);

		if (manifest?.structure !== undefined && (await fileExists(manifest.structure.beatsPath))) {
			return {
				...manifest.structure,
				cached: true,
			};
		}
	}

	await ensureMediaCacheDirs(layout);

	const runResult = await runner(buildAllin1Command(audioPath, layout.sourceDir, useUvx));

	if (runResult.exitCode !== 0) {
		throw new Error(`allin1 failed (exit ${String(runResult.exitCode)}): ${runResult.stderr}`);
	}

	const audioStem = path.parse(audioPath).name;
	const candidateJsonPath = resolveInsideDir(layout.sourceDir, `${audioStem}.json`);
	let rawOutput: unknown = await readJsonIfExists(candidateJsonPath);

	if (rawOutput === undefined) {
		rawOutput = await readJsonIfExists(layout.beatsPath);
	}

	if (rawOutput === undefined && runResult.stdout.trim().length > 0) {
		rawOutput = JSON.parse(runResult.stdout) as unknown;
	}

	if (rawOutput === undefined) {
		throw new Error(`allin1 completed without writing "${candidateJsonPath}" or "${layout.beatsPath}"`);
	}

	const parsed = parseAllin1Output(rawOutput);
	await writeJsonAtomic(layout.beatsPath, parsed);

	const persisted: Omit<StructureAnalysisResult, "cached"> = {
		...parsed,
		beatsPath: layout.beatsPath,
	};

	await updateManifest(layout, options.sourceUrl ?? options.sourceKey, { structure: persisted }, options.now);

	return {
		...persisted,
		cached: false,
	};
}

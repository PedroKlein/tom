import { readdir, rename } from "node:fs/promises";
import path from "node:path";
import { fileExists } from "../fs-utils.ts";
import { resolveStemSeparatorRecommendation } from "../health/registry.ts";
import type { StemSeparatorBackend } from "../health/types.ts";
import { type CommandSpec, execCommandRunner, getCurrentPlatform, type PlatformInfo } from "../runner.ts";
import { ensureMediaCacheDirs, getMediaCacheLayout, readManifest, updateManifest } from "./cache.ts";
import {
	CANONICAL_STEMS,
	type CanonicalStem,
	type CanonicalStemPaths,
	type SeparateStemsOptions,
	type SeparateStemsResult,
} from "./types.ts";

export interface StemBackendSelection {
	readonly backend: StemSeparatorBackend;
	readonly model: string;
}

export function selectStemBackend(
	platformInfo: PlatformInfo = getCurrentPlatform(),
	requestedBackend?: StemSeparatorBackend,
	requestedModel?: string,
): StemBackendSelection {
	const recommendation = resolveStemSeparatorRecommendation(platformInfo);
	const backend = requestedBackend ?? recommendation.backend;

	if (requestedModel !== undefined && requestedModel.trim().length > 0) {
		return { backend, model: requestedModel.trim() };
	}

	switch (backend) {
		case "mlx-audio-separator":
			return { backend, model: "BS-RoFormer-SW" };
		case "audio-separator":
			return { backend, model: "htdemucs_6s.yaml" };
		case "demucs":
			return { backend, model: "htdemucs_6s" };
	}
}

function buildStemSeparatorCommand(
	selection: StemBackendSelection,
	audioPath: string,
	stemsDir: string,
	useUvx: boolean,
	platformInfo: PlatformInfo,
): CommandSpec {
	// demucs picks MPS on Apple Silicon, where htdemucs_6s fails ("Output channels > 65536 not supported at the MPS
	// device"); its CPU path separates a minute of audio in about half a minute.
	const device = platformInfo.platform === "darwin" ? ["-d", "cpu"] : [];

	const args =
		selection.backend === "demucs"
			? [...device, "-n", selection.model, "-o", stemsDir, audioPath]
			: ["-m", selection.model, "--output_dir", stemsDir, "--output_format", "WAV", audioPath];

	if (useUvx) {
		return {
			command: "uvx",
			args: [selection.backend, ...args],
			timeoutMs: 1_200_000,
		};
	}

	return {
		command: selection.backend,
		args,
		timeoutMs: 1_200_000,
	};
}

async function listWavFilesRecursive(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true });
	const results: string[] = [];

	for (const entry of entries) {
		const fullPath = path.join(dir, entry.name);

		if (entry.isDirectory()) {
			const nested = await listWavFilesRecursive(fullPath);
			results.push(...nested);
		} else if (entry.isFile() && entry.name.toLowerCase().endsWith(".wav")) {
			results.push(fullPath);
		}
	}

	return results.sort((a, b) => a.localeCompare(b));
}

function matchCanonicalStem(filePath: string): CanonicalStem | undefined {
	const base = path.parse(filePath).name.toLowerCase();

	for (const stem of CANONICAL_STEMS) {
		if (base === stem) {
			return stem;
		}

		const pattern = new RegExp(`(?:^|[^a-z])${stem}(?:[^a-z]|$)`);

		if (pattern.test(base)) {
			return stem;
		}
	}

	return undefined;
}

export async function normalizeStemFiles(
	stemsDir: string,
	canonicalPaths: CanonicalStemPaths,
): Promise<CanonicalStemPaths> {
	const wavFiles = await listWavFilesRecursive(stemsDir);

	for (const wavFile of wavFiles) {
		const matched = matchCanonicalStem(wavFile);

		if (matched === undefined) {
			continue;
		}

		const targetPath = canonicalPaths[matched];

		if (path.resolve(wavFile) === path.resolve(targetPath)) {
			continue;
		}

		if (!(await fileExists(targetPath))) {
			await rename(wavFile, targetPath);
		}
	}

	const missing: CanonicalStem[] = [];

	for (const stem of CANONICAL_STEMS) {
		if (!(await fileExists(canonicalPaths[stem]))) {
			missing.push(stem);
		}
	}

	if (missing.length > 0) {
		throw new Error(`Stem separation did not produce all 6 canonical stems. Missing: ${missing.join(", ")}`);
	}

	return canonicalPaths;
}

async function allCanonicalStemsExist(stems: CanonicalStemPaths): Promise<boolean> {
	for (const stem of CANONICAL_STEMS) {
		if (!(await fileExists(stems[stem]))) {
			return false;
		}
	}

	return true;
}

export async function separateStems(options: SeparateStemsOptions): Promise<SeparateStemsResult> {
	const runner = options.runner ?? execCommandRunner;
	const platformInfo = options.platformInfo ?? getCurrentPlatform();
	const useUvx = options.useUvx ?? true;
	const force = options.force ?? false;
	const layout = getMediaCacheLayout(options.cacheDir, options.sourceKey);
	const audioPath = options.audioPath ?? layout.sourceAudioPath;
	const selection = selectStemBackend(platformInfo, options.backend, options.model);

	if (!force) {
		const manifest = await readManifest(layout);

		if (manifest?.stems !== undefined && (await allCanonicalStemsExist(manifest.stems.stems))) {
			return {
				...manifest.stems,
				cached: true,
			};
		}
	}

	await ensureMediaCacheDirs(layout);

	const runResult = await runner(
		buildStemSeparatorCommand(selection, audioPath, layout.stemsDir, useUvx, platformInfo),
	);

	if (runResult.exitCode !== 0) {
		throw new Error(
			`Stem separation (${selection.backend}) failed (exit ${String(runResult.exitCode)}): ${runResult.stderr}`,
		);
	}

	const stems = await normalizeStemFiles(layout.stemsDir, layout.stemPaths);

	const persisted: Omit<SeparateStemsResult, "cached"> = {
		backend: selection.backend,
		model: selection.model,
		stems,
	};

	await updateManifest(layout, options.sourceUrl ?? options.sourceKey, { stems: persisted }, options.now);

	return {
		...persisted,
		cached: false,
	};
}

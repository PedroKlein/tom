import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execCommandRunner } from "../runner.ts";
import { analyzeMixPureTs, buildSpectrumBandsAndCallouts } from "./ts-analyzer.ts";
import {
	type AnalyzeMixOptions,
	type DigitalEarAnalysisResult,
	DigitalEarError,
	type DigitalEarMetrics,
	ISO_THIRD_OCTAVE_BANDS_HZ,
} from "./types.ts";

const ANALYZE_MIX_SCRIPT = fileURLToPath(new URL("./analyze_mix.py", import.meta.url));

interface PythonAnalyzerPayload {
	readonly sampleRateHz: number;
	readonly channels: number;
	readonly durationSec: number;
	readonly fftSize: number;
	readonly loudness: {
		readonly integratedLufs: number;
		readonly shortTermMaxLufs: number;
		readonly shortTermMinLufs: number;
		readonly loudnessRangeLu: number;
	};
	readonly integrity: {
		readonly truePeakDbtp: number;
		readonly crestFactorDb: number;
		readonly clippingSampleCount: number;
		readonly dcOffsetDetected: boolean;
		readonly dcOffsetDbfs: number;
	};
	readonly stereo: {
		readonly correlation: number;
		readonly width: number;
		readonly monoWarning: boolean;
	};
	readonly bounceLevelsDb: readonly number[];
	readonly referenceIntegratedLufs: number | null;
	readonly referenceLevelsDb: readonly number[] | null;
}

function roundTo(value: number, decimals = 2): number {
	const factor = 10 ** decimals;

	return Math.round(value * factor) / factor;
}

function expectFiniteNumber(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new DigitalEarError(`Invalid numeric field "${field}" in Digital Ear output.`);
	}

	return value;
}

function parsePythonPayload(stdout: string): PythonAnalyzerPayload {
	let parsed: unknown;

	try {
		parsed = JSON.parse(stdout.trim());
	} catch (error) {
		throw new DigitalEarError(
			`Failed to parse Digital Ear JSON output: ${error instanceof Error ? error.message : String(error)}`,
		);
	}

	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new DigitalEarError("Digital Ear output must be a JSON object.");
	}

	const rec = parsed as Record<string, unknown>;
	const loudness = rec["loudness"] as Record<string, unknown> | undefined;
	const integrity = rec["integrity"] as Record<string, unknown> | undefined;
	const stereo = rec["stereo"] as Record<string, unknown> | undefined;
	const bounceLevels = rec["bounceLevelsDb"];

	if (
		loudness === undefined ||
		integrity === undefined ||
		stereo === undefined ||
		!Array.isArray(bounceLevels) ||
		bounceLevels.length !== ISO_THIRD_OCTAVE_BANDS_HZ.length
	) {
		throw new DigitalEarError("Digital Ear output is missing required DSP fields.");
	}

	const rawRefLevels = rec["referenceLevelsDb"];

	if (rawRefLevels !== null && rawRefLevels !== undefined) {
		if (!Array.isArray(rawRefLevels) || rawRefLevels.length !== ISO_THIRD_OCTAVE_BANDS_HZ.length) {
			throw new DigitalEarError("Digital Ear referenceLevelsDb has invalid length.");
		}
	}

	return {
		sampleRateHz: expectFiniteNumber(rec["sampleRateHz"], "sampleRateHz"),
		channels: expectFiniteNumber(rec["channels"], "channels"),
		durationSec: expectFiniteNumber(rec["durationSec"], "durationSec"),
		fftSize: expectFiniteNumber(rec["fftSize"], "fftSize"),
		loudness: {
			integratedLufs: expectFiniteNumber(loudness["integratedLufs"], "loudness.integratedLufs"),
			shortTermMaxLufs: expectFiniteNumber(loudness["shortTermMaxLufs"], "loudness.shortTermMaxLufs"),
			shortTermMinLufs: expectFiniteNumber(loudness["shortTermMinLufs"], "loudness.shortTermMinLufs"),
			loudnessRangeLu: expectFiniteNumber(loudness["loudnessRangeLu"], "loudness.loudnessRangeLu"),
		},
		integrity: {
			truePeakDbtp: expectFiniteNumber(integrity["truePeakDbtp"], "integrity.truePeakDbtp"),
			crestFactorDb: expectFiniteNumber(integrity["crestFactorDb"], "integrity.crestFactorDb"),
			clippingSampleCount: expectFiniteNumber(integrity["clippingSampleCount"], "integrity.clippingSampleCount"),
			dcOffsetDetected: Boolean(integrity["dcOffsetDetected"]),
			dcOffsetDbfs: expectFiniteNumber(integrity["dcOffsetDbfs"], "integrity.dcOffsetDbfs"),
		},
		stereo: {
			correlation: expectFiniteNumber(stereo["correlation"], "stereo.correlation"),
			width: expectFiniteNumber(stereo["width"], "stereo.width"),
			monoWarning: Boolean(stereo["monoWarning"]),
		},
		bounceLevelsDb: bounceLevels.map((v, idx) => expectFiniteNumber(v, `bounceLevelsDb[${String(idx)}]`)),
		referenceIntegratedLufs:
			rec["referenceIntegratedLufs"] === null || rec["referenceIntegratedLufs"] === undefined
				? null
				: expectFiniteNumber(rec["referenceIntegratedLufs"], "referenceIntegratedLufs"),
		referenceLevelsDb:
			rawRefLevels === null || rawRefLevels === undefined
				? null
				: (rawRefLevels as unknown[]).map((v, idx) => expectFiniteNumber(v, `referenceLevelsDb[${String(idx)}]`)),
	};
}

export function buildUvDigitalEarArgs(bouncePath: string, referencePath?: string): readonly string[] {
	const args = [
		"run",
		"--with",
		"librosa",
		"--with",
		"pyloudnorm",
		"--with",
		"soundfile",
		"--with",
		"numpy",
		"python",
		ANALYZE_MIX_SCRIPT,
		"--bounce",
		bouncePath,
	];

	if (referencePath !== undefined) {
		args.push("--reference", referencePath);
	}

	return args;
}

async function assertReadableFile(filePath: string, label: string): Promise<string> {
	const resolved = path.resolve(filePath);

	try {
		await access(resolved);
	} catch {
		throw new DigitalEarError(`${label} file not found: "${filePath}"`);
	}

	return resolved;
}

export async function analyzeMix(options: AnalyzeMixOptions): Promise<DigitalEarAnalysisResult> {
	const bouncePath = await assertReadableFile(options.bouncePath, "Bounce");

	const referencePath =
		options.referencePath !== undefined && options.referencePath.trim().length > 0
			? await assertReadableFile(options.referencePath, "Reference")
			: undefined;

	const preference = options.engine ?? "auto";

	if (preference === "ts-fallback") {
		return analyzeMixPureTs({
			bouncePath,
			...(referencePath !== undefined ? { referencePath } : {}),
		});
	}

	const runner = options.runner ?? execCommandRunner;
	const args = buildUvDigitalEarArgs(bouncePath, referencePath);

	const result = await runner({
		command: "uv",
		args,
		timeoutMs: options.timeoutMs ?? 120_000,
	});

	if (result.exitCode !== 0 || result.notFound === true) {
		if (preference === "uv-python") {
			throw new DigitalEarError(
				`Digital Ear uv execution failed (exit ${String(result.exitCode)}): ${result.stderr.trim() || "uv not available"}`,
			);
		}

		return analyzeMixPureTs({
			bouncePath,
			...(referencePath !== undefined ? { referencePath } : {}),
		});
	}

	const payload = parsePythonPayload(result.stdout);

	const loudnessDeltaDb =
		payload.referenceIntegratedLufs !== null
			? roundTo(payload.loudness.integratedLufs - payload.referenceIntegratedLufs, 2)
			: undefined;

	const { spectrumBands, callouts } = buildSpectrumBandsAndCallouts({
		bounceLevelsDb: payload.bounceLevelsDb,
		...(payload.referenceLevelsDb !== null ? { referenceLevelsDb: payload.referenceLevelsDb } : {}),
		...(loudnessDeltaDb !== undefined ? { loudnessOffsetDb: loudnessDeltaDb } : {}),
		clippingSampleCount: payload.integrity.clippingSampleCount,
		dcOffsetDetected: payload.integrity.dcOffsetDetected,
		dcOffsetDbfs: payload.integrity.dcOffsetDbfs,
		stereoCorrelation: payload.stereo.correlation,
	});

	const metrics: DigitalEarMetrics = {
		integratedLufs: {
			value: payload.loudness.integratedLufs,
			unit: "LUFS",
			provenance: "measured",
		},
		shortTermMaxLufs: {
			value: payload.loudness.shortTermMaxLufs,
			unit: "LUFS",
			provenance: "measured",
		},
		shortTermMinLufs: {
			value: payload.loudness.shortTermMinLufs,
			unit: "LUFS",
			provenance: "measured",
		},
		loudnessRangeLu: {
			value: payload.loudness.loudnessRangeLu,
			unit: "LU",
			provenance: "derived",
		},
		...(payload.referenceIntegratedLufs !== null
			? {
					referenceIntegratedLufs: {
						value: payload.referenceIntegratedLufs,
						unit: "LUFS",
						provenance: "measured" as const,
					},
				}
			: {}),
		...(loudnessDeltaDb !== undefined
			? {
					loudnessDeltaDb: {
						value: loudnessDeltaDb,
						unit: "dB",
						provenance: "derived" as const,
					},
				}
			: {}),
		truePeakDbtp: {
			value: payload.integrity.truePeakDbtp,
			unit: "dBTP",
			provenance: "measured",
		},
		crestFactorDb: {
			value: payload.integrity.crestFactorDb,
			unit: "dB",
			provenance: "derived",
		},
		stereoCorrelation: {
			value: payload.stereo.correlation,
			provenance: "measured",
		},
		stereoWidth: {
			value: payload.stereo.width,
			provenance: "derived",
		},
		monoCompatibilityWarning: {
			value: payload.stereo.monoWarning,
			provenance: "derived",
		},
		clippingDetected: {
			value: payload.integrity.clippingSampleCount > 0,
			provenance: "measured",
		},
		clippingSampleCount: {
			value: payload.integrity.clippingSampleCount,
			unit: "samples",
			provenance: "measured",
		},
		dcOffsetDetected: {
			value: payload.integrity.dcOffsetDetected,
			provenance: "measured",
		},
		dcOffsetDbfs: {
			value: payload.integrity.dcOffsetDbfs,
			unit: "dBFS",
			provenance: "measured",
		},
		spectrumBands,
		callouts,
	};

	return {
		bouncePath,
		...(referencePath !== undefined ? { referencePath } : {}),
		engine: "uv-python",
		sampleRateHz: payload.sampleRateHz,
		channels: payload.channels,
		durationSec: payload.durationSec,
		fftSize: payload.fftSize,
		metrics,
		analyzedAt: new Date().toISOString(),
	};
}

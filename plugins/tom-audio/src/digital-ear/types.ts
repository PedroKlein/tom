import type { CommandRunner } from "../runner.ts";

export const METRIC_PROVENANCES = ["measured", "estimate", "derived"] as const;
export type MetricProvenance = (typeof METRIC_PROVENANCES)[number];

export const SPECTRUM_BAND_KINDS = ["dip", "resonance", "neutral"] as const;
export type SpectrumBandKind = (typeof SPECTRUM_BAND_KINDS)[number];

export const ISO_THIRD_OCTAVE_BANDS_HZ = [
	20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150,
	4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
] as const;

export interface TaggedMetricValue<T = number> {
	readonly value: T;
	readonly unit?: string;
	readonly provenance: MetricProvenance;
}

export interface DigitalEarSpectrumBand {
	readonly frequencyHz: number;
	readonly levelDb: number;
	readonly referenceLevelDb?: number;
	readonly deltaDb?: number;
	readonly kind: SpectrumBandKind;
	readonly provenance: MetricProvenance;
}

export type DigitalEarCalloutKind = "resonance" | "dip" | "clipping" | "dc-offset" | "mono-compatibility";
export type DigitalEarCalloutSeverity = "info" | "warn" | "bad";

export interface DigitalEarCallout {
	readonly id: string;
	readonly kind: DigitalEarCalloutKind;
	readonly frequencyHz?: number;
	readonly title: string;
	readonly detail: string;
	readonly deltaDb?: number;
	readonly severity: DigitalEarCalloutSeverity;
	readonly provenance: MetricProvenance;
}

export interface DigitalEarMetrics {
	readonly integratedLufs: TaggedMetricValue;
	readonly shortTermMaxLufs: TaggedMetricValue;
	readonly shortTermMinLufs: TaggedMetricValue;
	readonly loudnessRangeLu: TaggedMetricValue;
	readonly referenceIntegratedLufs?: TaggedMetricValue;
	readonly loudnessDeltaDb?: TaggedMetricValue;
	readonly truePeakDbtp: TaggedMetricValue;
	readonly crestFactorDb: TaggedMetricValue;
	readonly stereoCorrelation: TaggedMetricValue;
	readonly stereoWidth: TaggedMetricValue;
	readonly monoCompatibilityWarning: TaggedMetricValue<boolean>;
	readonly clippingDetected: TaggedMetricValue<boolean>;
	readonly clippingSampleCount: TaggedMetricValue;
	readonly dcOffsetDetected: TaggedMetricValue<boolean>;
	readonly dcOffsetDbfs: TaggedMetricValue;
	readonly spectrumBands: readonly DigitalEarSpectrumBand[];
	readonly callouts: readonly DigitalEarCallout[];
}

export type DigitalEarEngine = "uv-python" | "ts-fallback";
export type DigitalEarEnginePreference = "auto" | DigitalEarEngine;

export interface DigitalEarAnalysisResult {
	readonly bouncePath: string;
	readonly referencePath?: string;
	readonly engine: DigitalEarEngine;
	readonly sampleRateHz: number;
	readonly channels: number;
	readonly durationSec: number;
	readonly fftSize: number;
	readonly metrics: DigitalEarMetrics;
	readonly analyzedAt: string;
}

export interface AnalyzeMixOptions {
	readonly bouncePath: string;
	readonly referencePath?: string;
	readonly runner?: CommandRunner;
	readonly engine?: DigitalEarEnginePreference;
	readonly timeoutMs?: number;
}

export class DigitalEarError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DigitalEarError";
	}
}

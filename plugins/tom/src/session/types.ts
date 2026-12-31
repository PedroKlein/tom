import type { MetricProvenance, MixCalloutKind, MixCalloutSeverity } from "../domain/index.ts";

export type CoverPipelineStepId = "yt_dlp" | "allin1" | "stems" | "ffmpeg" | "transcription" | "self_check";

export type CoverPipelineStepStatus = "pending" | "running" | "done" | "warn" | "error";

export interface CoverPipelineStep {
	readonly id: CoverPipelineStepId;
	readonly label: string;
	readonly detail?: string;
	readonly status: CoverPipelineStepStatus;
}

export interface CoverPipelineSectionScore {
	readonly label: string;
	readonly startBar: number;
	readonly endBar: number;
	readonly score: number;
	readonly flaggedBars: readonly number[];
}

export type StageTarget = "guitar" | "piano" | "vocal";

export interface CoverPipelinePayload {
	readonly jobId: string;
	readonly songTitle: string;
	readonly artist?: string;
	readonly sourceUrl?: string;
	readonly bpm?: number;
	readonly key?: string;
	readonly status: "running" | "done" | "error";
	readonly steps: readonly CoverPipelineStep[];
	readonly sectionScores: readonly CoverPipelineSectionScore[];
	readonly flaggedBarsCount: number;
	readonly stageTarget?: StageTarget;
}

export interface ChordCardItem {
	readonly symbol: string;
	readonly fingering?: string;
	readonly note?: string;
	readonly active?: boolean;
}

export interface ChordProgressionCardData {
	readonly id: string;
	readonly title: string;
	readonly subtitle?: string;
	readonly chords: readonly ChordCardItem[];
	readonly alphaTex?: string;
	readonly tempoBpm?: number;
	readonly speedPercent?: number;
	readonly loopBars?: {
		readonly startBar: number;
		readonly endBar: number;
	};
}

export interface LearnHarnessOption {
	readonly id: string;
	readonly label: string;
	readonly explanation?: string;
}

export interface LearnHarnessCheckCardData {
	readonly id: string;
	readonly title: string;
	readonly skillId?: string;
	readonly prompt: string;
	readonly audioChords?: readonly string[];
	readonly audioLabel?: string;
	readonly options: readonly LearnHarnessOption[];
	readonly correctOptionId: string;
	readonly heldByDefault?: boolean;
}

export interface MixDiagnosticMetric {
	readonly value: number;
	readonly unit?: string;
	readonly provenance: MetricProvenance;
}

export interface MixDiagnosticCallout {
	readonly kind: MixCalloutKind;
	readonly frequencyHz?: number;
	readonly title: string;
	readonly detail: string;
	readonly deltaDb?: number;
	readonly severity: MixCalloutSeverity;
	readonly provenance: MetricProvenance;
}

export interface MixDiagnosticCardData {
	readonly id: string;
	readonly title?: string;
	readonly bouncePath: string;
	readonly referencePath?: string;
	readonly integratedLufs: MixDiagnosticMetric;
	readonly truePeakDbtp: MixDiagnosticMetric;
	readonly stereoCorrelation: MixDiagnosticMetric;
	readonly topCallout?: MixDiagnosticCallout;
}

export interface MusicSessionHeaderState {
	readonly songTitle: string;
	readonly key: string;
	readonly initialBpm: number;
	readonly tunerNote: string;
	readonly tunerCents: number;
	readonly initialElapsedSec: number;
	readonly stageTarget: StageTarget;
}

export interface QuickChipItem {
	readonly id: string;
	readonly label: string;
	readonly prompt: string;
}

export interface RecordedTakeContext {
	readonly id: string;
	readonly durationSec: number;
	readonly mimeType: string;
	readonly recordedAt: string;
	readonly note: string;
}

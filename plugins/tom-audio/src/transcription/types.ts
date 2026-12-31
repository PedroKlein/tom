export const DEFAULT_GATEWAY_ALIAS = "heavy-1";
export const DEFAULT_SELF_CHECK_MIN_SCORE = 0.72;
export const DEFAULT_SELF_CHECK_MAX_RETRIES = 2;
export const DEFAULT_REVIEW_CONFIDENCE_THRESHOLD = 0.7;

export type TranscriptionInstrument = "guitar" | "piano" | "bass" | "vocals" | "other";

export interface TimeSignature {
	readonly numerator: number;
	readonly denominator: number;
}

export class TranscriptionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TranscriptionError";
	}
}

export interface SectionTranscriptionInput {
	readonly sectionIndex: number;
	readonly id: string;
	readonly label: string;
	readonly startSec: number;
	readonly endSec: number;
	readonly startBar: number;
	readonly bpm: number;
	readonly timeSignature?: TimeSignature;
	readonly downbeats: readonly number[];
	readonly beats?: readonly number[];
	readonly audioClipPath: string;
	readonly stemAudioPath?: string;
	readonly stemSliceMode?: "full-track" | "section-clip";
	readonly videoClipPath?: string;
	readonly fretboardCropPath?: string;
	readonly keyframePaths?: readonly string[];
	readonly instrument: TranscriptionInstrument;
	readonly tuning?: readonly string[];
	readonly capo?: number;
	readonly key?: string;
}

export interface SymbolicNoteHint {
	readonly startSec: number;
	readonly durationSec: number;
	readonly midi: number;
	readonly string?: number;
	readonly fret?: number;
	readonly velocity?: number;
}

export interface SymbolicGroundingResult {
	readonly source: string;
	readonly alphaTexHint?: string;
	readonly notes: readonly SymbolicNoteHint[];
	readonly confidence: number;
}

export interface FingerPositionHint {
	readonly finger: "thumb" | "index" | "middle" | "ring" | "pinky";
	readonly fret: number;
	readonly string?: number;
}

export interface HandPositionHint {
	readonly timeSec: number;
	readonly bar?: number;
	readonly positionFret?: number;
	readonly fretRange?: readonly [number, number];
	readonly confidence: number;
	readonly fingerPositions?: readonly FingerPositionHint[];
	readonly notes?: string;
}

export interface HandPositionGroundingResult {
	readonly source: string;
	readonly hints: readonly HandPositionHint[];
	readonly confidence: number;
}

export interface SkippedGroundingAdapter {
	readonly adapter: string;
	readonly reason: string;
}

export interface SectionGroundingContext {
	readonly symbolicHints?: SymbolicGroundingResult;
	readonly handPositionHints?: HandPositionGroundingResult;
	readonly skippedAdapters: readonly SkippedGroundingAdapter[];
}

export interface SymbolicGroundingAdapter {
	readonly name: string;
	readonly isAvailable: () => Promise<boolean>;
	readonly extract: (input: SectionTranscriptionInput) => Promise<SymbolicGroundingResult | null>;
}

export interface HandPositionGroundingAdapter {
	readonly name: string;
	readonly isAvailable: () => Promise<boolean>;
	readonly extract: (input: SectionTranscriptionInput) => Promise<HandPositionGroundingResult | null>;
}

export interface GatewayAttachment {
	readonly kind: "audio" | "video" | "image";
	readonly path: string;
	readonly label?: string;
}

export interface GatewayTranscriptionRequest {
	readonly alias: string;
	readonly systemPrompt: string;
	readonly userPrompt: string;
	readonly attachments: readonly GatewayAttachment[];
	readonly sectionId: string;
	readonly attempt: number;
}

export interface GatewayTranscriptionResponse {
	readonly text: string;
	readonly model?: string;
	readonly usage?: {
		readonly inputTokens?: number;
		readonly outputTokens?: number;
	};
}

export interface GatewayModelClient {
	readonly complete: (request: GatewayTranscriptionRequest) => Promise<GatewayTranscriptionResponse>;
}

export interface TranscribedBarDraft {
	readonly barNumber: number;
	readonly sectionId: string;
	readonly sectionLabel: string;
	readonly alphaTex: string;
	readonly confidence: number;
	readonly selfCheckScore?: number;
	readonly verified: boolean;
	readonly needsHumanReview: boolean;
	readonly reviewNotes: readonly string[];
	readonly startSec?: number;
	readonly endSec?: number;
}

export interface SelfCheckBarDiscrepancy {
	readonly barNumber: number;
	readonly score: number;
	readonly chromaSimilarity: number;
	readonly onsetSimilarity: number;
	readonly pitchContourSimilarity: number;
	readonly summary: string;
}

export interface SelfCheckResult {
	readonly sectionId: string;
	readonly score: number;
	readonly chromaSimilarity: number;
	readonly onsetSimilarity: number;
	readonly pitchContourSimilarity: number;
	readonly passed: boolean;
	readonly barScores: readonly SelfCheckBarDiscrepancy[];
	readonly mismatchedBars: readonly SelfCheckBarDiscrepancy[];
	readonly discrepancySummary: string;
	readonly synthMode: "ts-plucked" | "external";
}

export interface SectionRefinementFeedback {
	readonly previousAttempt: number;
	readonly previousScore: number;
	readonly previousBars: readonly TranscribedBarDraft[];
	readonly mismatchedBars: readonly SelfCheckBarDiscrepancy[];
	readonly discrepancySummary: string;
}

export interface SectionTranscriptionDraft {
	readonly sectionId: string;
	readonly label: string;
	readonly startSec: number;
	readonly endSec: number;
	readonly startBar: number;
	readonly endBar: number;
	readonly attempts: number;
	readonly selfCheck: SelfCheckResult;
	readonly bars: readonly TranscribedBarDraft[];
	readonly grounding: SectionGroundingContext;
	readonly reviewNotes: readonly string[];
}

export interface TranscriptionSyncPoint {
	readonly bar: number;
	readonly beat?: number;
	readonly timeSec: number;
}

export interface TranscriptionDraftReport {
	readonly schemaVersion: 1;
	readonly songSlug?: string;
	readonly title: string;
	readonly artist?: string;
	readonly instrument: TranscriptionInstrument;
	readonly gatewayAlias: string;
	readonly bpm: number;
	readonly timeSignature: TimeSignature;
	readonly tuning?: readonly string[];
	readonly capo?: number;
	readonly key?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly overallScore: number;
	readonly overallConfidence: number;
	readonly verifiedBars: readonly number[];
	readonly flaggedBars: readonly number[];
	readonly syncPoints: readonly TranscriptionSyncPoint[];
	readonly sections: readonly SectionTranscriptionDraft[];
	readonly bars: readonly TranscribedBarDraft[];
}

export interface TranscriptionProgressEvent {
	readonly sectionId: string;
	readonly sectionLabel: string;
	readonly stage: "grounding" | "transcribe" | "self-check" | "assemble" | "persist";
	readonly attempt?: number;
	readonly score?: number;
	readonly message: string;
}

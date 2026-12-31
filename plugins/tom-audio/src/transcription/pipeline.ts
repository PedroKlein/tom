import type { CanonicalStem, CoverMediaPipelineResult } from "../pipeline/types.ts";
import { assembleAlphaTexScore, type PersistTranscriptionDraftResult, persistTranscriptionDraft } from "./assembler.ts";
import { collectSectionGrounding } from "./grounding.ts";
import { type ExternalSynthRenderer, transcribeSectionWithSelfCheck } from "./self-check.ts";
import {
	DEFAULT_GATEWAY_ALIAS,
	DEFAULT_REVIEW_CONFIDENCE_THRESHOLD,
	DEFAULT_SELF_CHECK_MAX_RETRIES,
	DEFAULT_SELF_CHECK_MIN_SCORE,
	type GatewayModelClient,
	type HandPositionGroundingAdapter,
	type SectionTranscriptionDraft,
	type SectionTranscriptionInput,
	type SymbolicGroundingAdapter,
	type TimeSignature,
	type TranscribedBarDraft,
	type TranscriptionDraftReport,
	TranscriptionError,
	type TranscriptionInstrument,
	type TranscriptionProgressEvent,
} from "./types.ts";

const DEFAULT_TIME_SIGNATURE: TimeSignature = { numerator: 4, denominator: 4 };

function stemKeyForInstrument(instrument: TranscriptionInstrument): CanonicalStem {
	switch (instrument) {
		case "guitar":
			return "guitar";
		case "piano":
			return "piano";
		case "bass":
			return "bass";
		case "vocals":
			return "vocals";
		case "other":
			return "other";
	}
}

export interface BuildSectionInputsOptions {
	readonly instrument: TranscriptionInstrument;
	readonly timeSignature?: TimeSignature;
	readonly tuning?: readonly string[];
	readonly capo?: number;
	readonly key?: string;
}

export function buildSectionInputsFromMediaPipeline(
	media: CoverMediaPipelineResult,
	options: BuildSectionInputsOptions,
): readonly SectionTranscriptionInput[] {
	const structure = media.structure;

	if (structure === undefined || structure.sections.length === 0) {
		throw new TranscriptionError("Cover media pipeline result has no structure sections to transcribe.");
	}

	const ts = options.timeSignature ?? DEFAULT_TIME_SIGNATURE;
	const barDurationFallback = (60 / Math.max(1, structure.bpm)) * (4 / ts.denominator) * ts.numerator;
	const stemKey = stemKeyForInstrument(options.instrument);
	const stemAudioPath = media.stems?.stems[stemKey];
	const clips = media.slices?.clips ?? [];
	const crops = media.slices?.crops ?? [];

	let nextStartBar = 1;

	return structure.sections.map((section, index) => {
		const sectionDownbeats = structure.downbeats.filter(
			(d) => d >= section.startSec - 0.05 && d < section.endSec - 0.02,
		);

		const sectionBeats = structure.beats.filter((b) => b >= section.startSec - 0.05 && b < section.endSec - 0.02);

		const barCount = Math.max(
			1,
			sectionDownbeats.length > 0
				? sectionDownbeats.length
				: Math.round(Math.max(barDurationFallback, section.endSec - section.startSec) / barDurationFallback),
		);

		const startBar = nextStartBar;
		nextStartBar += barCount;

		const matchedClip = clips.find(
			(clip) => Math.abs(clip.startSec - section.startSec) < 0.25 && Math.abs(clip.endSec - section.endSec) < 0.25,
		);

		const matchedCrop = crops.find(
			(crop) =>
				crop.startSec !== undefined &&
				crop.endSec !== undefined &&
				Math.abs(crop.startSec - section.startSec) < 0.25 &&
				Math.abs(crop.endSec - section.endSec) < 0.25,
		);

		const audioClipPath =
			matchedClip !== undefined && !matchedClip.includeVideo ? matchedClip.path : media.fetch.audioPath;

		const videoClipPath = matchedClip?.includeVideo === true ? matchedClip.path : media.fetch.videoPath;

		return {
			sectionIndex: index,
			id: `sec-${String(index + 1)}-${section.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
			label: section.label,
			startSec: section.startSec,
			endSec: section.endSec,
			startBar,
			bpm: structure.bpm,
			timeSignature: ts,
			downbeats: sectionDownbeats,
			beats: sectionBeats,
			audioClipPath,
			...(stemAudioPath !== undefined ? { stemAudioPath, stemSliceMode: "full-track" as const } : {}),
			...(videoClipPath !== undefined ? { videoClipPath } : {}),
			...(matchedCrop !== undefined
				? { fretboardCropPath: matchedCrop.path, keyframePaths: matchedCrop.keyframePaths }
				: {}),
			instrument: options.instrument,
			...(options.tuning !== undefined ? { tuning: options.tuning } : {}),
			...(options.capo !== undefined ? { capo: options.capo } : {}),
			...(options.key !== undefined ? { key: options.key } : {}),
		};
	});
}

export interface RunTranscriptionPipelineOptions {
	readonly title: string;
	readonly artist?: string;
	readonly instrument: TranscriptionInstrument;
	readonly bpm: number;
	readonly timeSignature?: TimeSignature;
	readonly tuning?: readonly string[];
	readonly capo?: number;
	readonly key?: string;
	readonly sections: readonly SectionTranscriptionInput[];
	readonly gatewayClient: GatewayModelClient;
	readonly gatewayAlias?: string;
	readonly symbolicAdapter?: SymbolicGroundingAdapter | null;
	readonly handPositionAdapter?: HandPositionGroundingAdapter | null;
	readonly minScore?: number;
	readonly maxRetries?: number;
	readonly reviewConfidenceThreshold?: number;
	readonly customSynthRenderer?: ExternalSynthRenderer;
	readonly libraryDir?: string;
	readonly songSlug?: string;
	readonly now?: () => Date;
	readonly onProgress?: (event: TranscriptionProgressEvent) => void;
}

export interface RunTranscriptionPipelineResult {
	readonly alphaTex: string;
	readonly report: TranscriptionDraftReport;
	readonly persisted?: PersistTranscriptionDraftResult;
}

function average(values: readonly number[]): number {
	if (values.length === 0) {
		return 0;
	}

	let sum = 0;

	for (const v of values) {
		sum += v;
	}

	return sum / values.length;
}

export async function runTranscriptionPipeline(
	options: RunTranscriptionPipelineOptions,
): Promise<RunTranscriptionPipelineResult> {
	if (options.sections.length === 0) {
		throw new TranscriptionError("runTranscriptionPipeline requires at least one section.");
	}

	const gatewayAlias = (options.gatewayAlias ?? DEFAULT_GATEWAY_ALIAS).trim();

	if (gatewayAlias.length === 0) {
		throw new TranscriptionError("gatewayAlias must be a non-empty Pi Roam Gateway alias.");
	}

	const ts = options.timeSignature ?? DEFAULT_TIME_SIGNATURE;
	const minScore = options.minScore ?? DEFAULT_SELF_CHECK_MIN_SCORE;
	const maxRetries = options.maxRetries ?? DEFAULT_SELF_CHECK_MAX_RETRIES;
	const reviewThreshold = options.reviewConfidenceThreshold ?? DEFAULT_REVIEW_CONFIDENCE_THRESHOLD;
	const nowFn = options.now ?? (() => new Date());

	const sectionDrafts: SectionTranscriptionDraft[] = [];
	const allBars: TranscribedBarDraft[] = [];

	for (const section of options.sections) {
		options.onProgress?.({
			sectionId: section.id,
			sectionLabel: section.label,
			stage: "grounding",
			message: `Collecting optional local grounding for section "${section.label}"`,
		});

		const grounding = await collectSectionGrounding(section, {
			symbolicAdapter: options.symbolicAdapter,
			handPositionAdapter: options.handPositionAdapter,
		});

		const sectionDraft = await transcribeSectionWithSelfCheck({
			client: options.gatewayClient,
			gatewayAlias,
			section,
			grounding,
			minScore,
			maxRetries,
			reviewConfidenceThreshold: reviewThreshold,
			...(options.customSynthRenderer !== undefined ? { customSynthRenderer: options.customSynthRenderer } : {}),
			...(options.onProgress !== undefined ? { onProgress: options.onProgress } : {}),
		});

		sectionDrafts.push(sectionDraft);
		allBars.push(...sectionDraft.bars);
	}

	options.onProgress?.({
		sectionId: "score",
		sectionLabel: options.title,
		stage: "assemble",
		message: `Assembling ${String(allBars.length)} bars across ${String(sectionDrafts.length)} sections into score.alphatex`,
	});

	const assembled = assembleAlphaTexScore({
		title: options.title,
		...(options.artist !== undefined ? { artist: options.artist } : {}),
		instrument: options.instrument,
		bpm: options.bpm,
		timeSignature: ts,
		...(options.tuning !== undefined ? { tuning: options.tuning } : {}),
		...(options.capo !== undefined ? { capo: options.capo } : {}),
		bars: allBars,
	});

	const timestamp = nowFn().toISOString();
	const overallScore = Number(average(sectionDrafts.map((s) => s.selfCheck.score)).toFixed(4));
	const overallConfidence = Number(average(allBars.map((b) => b.confidence)).toFixed(4));

	const report: TranscriptionDraftReport = {
		schemaVersion: 1,
		...(options.songSlug !== undefined ? { songSlug: options.songSlug } : {}),
		title: options.title,
		...(options.artist !== undefined ? { artist: options.artist } : {}),
		instrument: options.instrument,
		gatewayAlias,
		bpm: options.bpm,
		timeSignature: ts,
		...(options.tuning !== undefined ? { tuning: options.tuning } : {}),
		...(options.capo !== undefined ? { capo: options.capo } : {}),
		...(options.key !== undefined ? { key: options.key } : {}),
		createdAt: timestamp,
		updatedAt: timestamp,
		overallScore,
		overallConfidence,
		verifiedBars: allBars.filter((b) => b.verified).map((b) => b.barNumber),
		flaggedBars: allBars.filter((b) => !b.verified && b.needsHumanReview).map((b) => b.barNumber),
		syncPoints: assembled.syncPoints,
		sections: sectionDrafts,
		bars: allBars,
	};

	if (options.libraryDir !== undefined && options.songSlug !== undefined) {
		options.onProgress?.({
			sectionId: "score",
			sectionLabel: options.title,
			stage: "persist",
			message: `Persisting draft score and report to songs/${options.songSlug}/`,
		});

		const persisted = await persistTranscriptionDraft({
			libraryDir: options.libraryDir,
			songSlug: options.songSlug,
			report,
			now: nowFn,
		});

		return {
			alphaTex: persisted.alphaTex,
			report: persisted.report,
			persisted,
		};
	}

	return {
		alphaTex: assembled.alphaTex,
		report,
	};
}

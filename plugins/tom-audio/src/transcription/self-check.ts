import { readWavFile, type WavAudioData } from "../digital-ear/wav-pcm.ts";
import { midiToHz, synthesizeAlphaTexBars } from "./alphatex.ts";
import { transcribeSectionWithGateway } from "./gateway.ts";
import {
	DEFAULT_GATEWAY_ALIAS,
	DEFAULT_REVIEW_CONFIDENCE_THRESHOLD,
	DEFAULT_SELF_CHECK_MAX_RETRIES,
	DEFAULT_SELF_CHECK_MIN_SCORE,
	type GatewayModelClient,
	type SectionGroundingContext,
	type SectionRefinementFeedback,
	type SectionTranscriptionDraft,
	type SectionTranscriptionInput,
	type SelfCheckBarDiscrepancy,
	type SelfCheckResult,
	type TimeSignature,
	type TranscribedBarDraft,
	type TranscriptionProgressEvent,
} from "./types.ts";

const DEFAULT_TIME_SIGNATURE: TimeSignature = { numerator: 4, denominator: 4 };
const MIN_CHROMA_MIDI = 36;
const MAX_CHROMA_MIDI = 83;
const ACTIVE_ENERGY_THRESHOLD = 1e-6;

export type ExternalSynthRenderer = (options: {
	readonly bars: readonly TranscribedBarDraft[];
	readonly section: SectionTranscriptionInput;
	readonly sampleRate: number;
	readonly durationSec: number;
}) => Promise<Float64Array>;

export interface AudioSimilarityMetrics {
	readonly score: number;
	readonly chromaSimilarity: number;
	readonly onsetSimilarity: number;
	readonly pitchContourSimilarity: number;
}

function mixToMono(wav: WavAudioData): Float64Array {
	const mono = new Float64Array(wav.frames);

	if (wav.channels === 1) {
		const ch0 = wav.channelData[0];

		if (ch0 !== undefined) {
			mono.set(ch0);
		}

		return mono;
	}

	const scale = 1 / wav.channels;

	for (let ch = 0; ch < wav.channels; ch += 1) {
		const data = wav.channelData[ch];

		if (data === undefined) {
			continue;
		}

		for (let i = 0; i < wav.frames; i += 1) {
			mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) * scale;
		}
	}

	return mono;
}

function goertzelPower(frame: Float64Array, start: number, length: number, sampleRate: number, hz: number): number {
	const omega = (2 * Math.PI * hz) / sampleRate;
	const coeff = 2 * Math.cos(omega);
	let s1 = 0;
	let s2 = 0;

	for (let i = 0; i < length; i += 1) {
		const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, length - 1));
		const sample = (frame[start + i] ?? 0) * window;
		const s0 = sample + coeff * s1 - s2;
		s2 = s1;
		s1 = s0;
	}

	return Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
}

interface FrameFeatures {
	readonly chroma: Float64Array;
	readonly energy: number;
	readonly dominantPitchClass: number;
}

function extractFrameFeatures(samples: Float64Array, sampleRate: number): readonly FrameFeatures[] {
	const frameSize = Math.max(256, Math.min(2048, Math.round(sampleRate * 0.046)));
	const hopSize = Math.max(128, Math.round(frameSize / 2));
	const features: FrameFeatures[] = [];

	for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
		let energy = 0;

		for (let i = 0; i < frameSize; i += 1) {
			const v = samples[start + i] ?? 0;
			energy += v * v;
		}

		energy /= frameSize;

		const chroma = new Float64Array(12);

		if (energy > ACTIVE_ENERGY_THRESHOLD) {
			for (let midi = MIN_CHROMA_MIDI; midi <= MAX_CHROMA_MIDI; midi += 1) {
				const hz = midiToHz(midi);

				if (hz >= sampleRate * 0.45) {
					continue;
				}

				const power = goertzelPower(samples, start, frameSize, sampleRate, hz);
				const pc = midi % 12;
				chroma[pc] = (chroma[pc] ?? 0) + power;
			}
		}

		let dominantPitchClass = -1;
		let maxPower = 0;

		for (let pc = 0; pc < 12; pc += 1) {
			const val = chroma[pc] ?? 0;

			if (val > maxPower) {
				maxPower = val;
				dominantPitchClass = pc;
			}
		}

		features.push({ chroma, energy, dominantPitchClass });
	}

	return features;
}

function cosineSimilarity(a: Float64Array, b: Float64Array): number {
	const len = Math.min(a.length, b.length);
	let dot = 0;
	let normA = 0;
	let normB = 0;

	for (let i = 0; i < len; i += 1) {
		const va = a[i] ?? 0;
		const vb = b[i] ?? 0;
		dot += va * vb;
		normA += va * va;
		normB += vb * vb;
	}

	if (normA <= 0 || normB <= 0) {
		return 0;
	}

	return Math.max(0, Math.min(1, dot / Math.sqrt(normA * normB)));
}

function computeOnsetEnvelope(features: readonly FrameFeatures[]): Float64Array {
	const raw = new Float64Array(features.length);

	for (let i = 1; i < features.length; i += 1) {
		const curr = Math.sqrt(features[i]?.energy ?? 0);
		const prev = Math.sqrt(features[i - 1]?.energy ?? 0);
		raw[i] = Math.max(0, curr - prev);
	}

	const smoothed = new Float64Array(features.length);

	for (let i = 0; i < features.length; i += 1) {
		const prev = raw[i - 1] ?? 0;
		const curr = raw[i] ?? 0;
		const next = raw[i + 1] ?? 0;
		smoothed[i] = 0.25 * prev + 0.5 * curr + 0.25 * next;
	}

	return smoothed;
}

export function compareAudioBuffers(
	reference: Float64Array,
	candidate: Float64Array,
	sampleRate: number,
): AudioSimilarityMetrics {
	const refFeatures = extractFrameFeatures(reference, sampleRate);
	const candFeatures = extractFrameFeatures(candidate, sampleRate);
	const frameCount = Math.min(refFeatures.length, candFeatures.length);

	if (frameCount === 0) {
		return { score: 0, chromaSimilarity: 0, onsetSimilarity: 0, pitchContourSimilarity: 0 };
	}

	let chromaSum = 0;
	let pitchMatchSum = 0;
	let activeFrames = 0;

	for (let i = 0; i < frameCount; i += 1) {
		const rf = refFeatures[i];
		const cf = candFeatures[i];

		if (rf === undefined || cf === undefined) {
			continue;
		}

		const refActive = rf.energy > ACTIVE_ENERGY_THRESHOLD;
		const candActive = cf.energy > ACTIVE_ENERGY_THRESHOLD;

		if (!refActive && !candActive) {
			continue;
		}

		activeFrames += 1;

		if (refActive && candActive) {
			chromaSum += cosineSimilarity(rf.chroma, cf.chroma);

			if (rf.dominantPitchClass >= 0 && rf.dominantPitchClass === cf.dominantPitchClass) {
				pitchMatchSum += 1;
			}
		}
	}

	const chromaSimilarity = activeFrames > 0 ? chromaSum / activeFrames : 1;
	const pitchContourSimilarity = activeFrames > 0 ? pitchMatchSum / activeFrames : 1;
	const refOnsets = computeOnsetEnvelope(refFeatures.slice(0, frameCount));
	const candOnsets = computeOnsetEnvelope(candFeatures.slice(0, frameCount));
	const onsetSimilarity = activeFrames > 0 ? cosineSimilarity(refOnsets, candOnsets) : 1;

	const score = Math.max(
		0,
		Math.min(1, 0.5 * chromaSimilarity + 0.25 * onsetSimilarity + 0.25 * pitchContourSimilarity),
	);

	return {
		score,
		chromaSimilarity,
		onsetSimilarity,
		pitchContourSimilarity,
	};
}

function describeBarDiscrepancy(barNumber: number, metrics: AudioSimilarityMetrics, minScore: number): string {
	if (metrics.score >= minScore) {
		return `Bar ${String(barNumber)} matches stem (score ${metrics.score.toFixed(2)}).`;
	}

	const issues: string[] = [];

	if (metrics.chromaSimilarity < minScore) {
		issues.push(`chroma mismatch (${metrics.chromaSimilarity.toFixed(2)})`);
	}

	if (metrics.pitchContourSimilarity < minScore) {
		issues.push(`dominant pitch mismatch (${metrics.pitchContourSimilarity.toFixed(2)})`);
	}

	if (metrics.onsetSimilarity < minScore) {
		issues.push(`rhythm/onset mismatch (${metrics.onsetSimilarity.toFixed(2)})`);
	}

	return issues.length > 0
		? `Bar ${String(barNumber)}: ${issues.join(", ")}.`
		: `Bar ${String(barNumber)} scored ${metrics.score.toFixed(2)} below threshold ${minScore.toFixed(2)}.`;
}

function sliceStemToSection(mono: Float64Array, sampleRate: number, section: SectionTranscriptionInput): Float64Array {
	const sectionDuration = Math.max(0.1, section.endSec - section.startSec);
	const stemDuration = mono.length / sampleRate;

	const shouldSlice =
		section.stemSliceMode === "full-track" ||
		(section.stemSliceMode === undefined && section.startSec > 0 && stemDuration > sectionDuration + 0.5);

	if (!shouldSlice) {
		return mono;
	}

	const startSample = Math.max(0, Math.round(section.startSec * sampleRate));
	const endSample = Math.min(mono.length, Math.round(section.endSec * sampleRate));

	return mono.subarray(startSample, Math.max(startSample + 1, endSample));
}

export interface EvaluateSectionSelfCheckOptions {
	readonly section: SectionTranscriptionInput;
	readonly bars: readonly TranscribedBarDraft[];
	readonly minScore?: number;
	readonly customSynthRenderer?: ExternalSynthRenderer;
}

export async function evaluateSectionSelfCheck(options: EvaluateSectionSelfCheckOptions): Promise<SelfCheckResult> {
	const minScore = options.minScore ?? DEFAULT_SELF_CHECK_MIN_SCORE;
	const stemPath = options.section.stemAudioPath ?? options.section.audioClipPath;
	const wav = await readWavFile(stemPath);
	const monoStem = sliceStemToSection(mixToMono(wav), wav.sampleRate, options.section);
	const durationSec = Math.max(0.1, monoStem.length / wav.sampleRate);
	const ts: TimeSignature = options.section.timeSignature ?? DEFAULT_TIME_SIGNATURE;

	const synthBuffer =
		options.customSynthRenderer !== undefined
			? await options.customSynthRenderer({
					bars: options.bars,
					section: options.section,
					sampleRate: wav.sampleRate,
					durationSec,
				})
			: synthesizeAlphaTexBars(
					options.bars.map((b) => b.alphaTex),
					{
						bpm: options.section.bpm,
						timeSignature: ts,
						sampleRate: wav.sampleRate,
						durationSec,
						...(options.section.tuning !== undefined ? { tuning: options.section.tuning } : {}),
						...(options.section.capo !== undefined ? { capo: options.section.capo } : {}),
					},
				);

	const overall = compareAudioBuffers(monoStem, synthBuffer, wav.sampleRate);
	const barCount = Math.max(1, options.bars.length);
	const samplesPerBar = Math.floor(Math.min(monoStem.length, synthBuffer.length) / barCount);
	const barScores: SelfCheckBarDiscrepancy[] = [];

	options.bars.forEach((bar, index) => {
		const start = index * samplesPerBar;
		const end = index === barCount - 1 ? Math.min(monoStem.length, synthBuffer.length) : (index + 1) * samplesPerBar;

		const barMetrics = compareAudioBuffers(
			monoStem.subarray(start, end),
			synthBuffer.subarray(start, end),
			wav.sampleRate,
		);

		barScores.push({
			barNumber: bar.barNumber,
			score: barMetrics.score,
			chromaSimilarity: barMetrics.chromaSimilarity,
			onsetSimilarity: barMetrics.onsetSimilarity,
			pitchContourSimilarity: barMetrics.pitchContourSimilarity,
			summary: describeBarDiscrepancy(bar.barNumber, barMetrics, minScore),
		});
	});

	const mismatchedBars = barScores.filter((b) => b.score < minScore);

	const discrepancySummary =
		mismatchedBars.length === 0
			? `All ${String(barScores.length)} bars matched the isolated stem (overall score ${overall.score.toFixed(2)}).`
			: `${String(mismatchedBars.length)} of ${String(barScores.length)} bars mismatched stem (bars ${mismatchedBars.map((b) => String(b.barNumber)).join(", ")}); overall chroma=${overall.chromaSimilarity.toFixed(2)}, onset=${overall.onsetSimilarity.toFixed(2)}, pitch=${overall.pitchContourSimilarity.toFixed(2)}.`;

	return {
		sectionId: options.section.id,
		score: overall.score,
		chromaSimilarity: overall.chromaSimilarity,
		onsetSimilarity: overall.onsetSimilarity,
		pitchContourSimilarity: overall.pitchContourSimilarity,
		passed: overall.score >= minScore && mismatchedBars.length === 0,
		barScores,
		mismatchedBars,
		discrepancySummary,
		synthMode: options.customSynthRenderer !== undefined ? "external" : "ts-plucked",
	};
}

export interface TranscribeSectionWithSelfCheckOptions {
	readonly client: GatewayModelClient;
	readonly gatewayAlias?: string;
	readonly section: SectionTranscriptionInput;
	readonly grounding: SectionGroundingContext;
	readonly minScore?: number;
	readonly maxRetries?: number;
	readonly reviewConfidenceThreshold?: number;
	readonly customSynthRenderer?: ExternalSynthRenderer;
	readonly onProgress?: (event: TranscriptionProgressEvent) => void;
}

export async function transcribeSectionWithSelfCheck(
	options: TranscribeSectionWithSelfCheckOptions,
): Promise<SectionTranscriptionDraft> {
	const minScore = options.minScore ?? DEFAULT_SELF_CHECK_MIN_SCORE;
	const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_SELF_CHECK_MAX_RETRIES);
	const reviewThreshold = options.reviewConfidenceThreshold ?? DEFAULT_REVIEW_CONFIDENCE_THRESHOLD;
	const gatewayAlias = options.gatewayAlias ?? DEFAULT_GATEWAY_ALIAS;
	const totalAttempts = 1 + maxRetries;

	let bestBars: readonly TranscribedBarDraft[] | undefined;
	let bestSelfCheck: SelfCheckResult | undefined;
	let bestNotes: readonly string[] = [];
	let refinement: SectionRefinementFeedback | undefined;
	let attemptsRun = 0;

	for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
		attemptsRun = attempt;

		options.onProgress?.({
			sectionId: options.section.id,
			sectionLabel: options.section.label,
			stage: "transcribe",
			attempt,
			message: `Transcribing section "${options.section.label}" (attempt ${String(attempt)}/${String(totalAttempts)}) via ${gatewayAlias}`,
		});

		const draft = await transcribeSectionWithGateway({
			client: options.client,
			gatewayAlias,
			section: options.section,
			grounding: options.grounding,
			...(refinement !== undefined ? { refinement } : {}),
			attempt,
			reviewConfidenceThreshold: reviewThreshold,
		});

		const selfCheck = await evaluateSectionSelfCheck({
			section: options.section,
			bars: draft.bars,
			minScore,
			...(options.customSynthRenderer !== undefined ? { customSynthRenderer: options.customSynthRenderer } : {}),
		});

		options.onProgress?.({
			sectionId: options.section.id,
			sectionLabel: options.section.label,
			stage: "self-check",
			attempt,
			score: selfCheck.score,
			message: `Self-check attempt ${String(attempt)}: score ${selfCheck.score.toFixed(2)} (${selfCheck.passed ? "passed" : "retry needed"})`,
		});

		if (bestSelfCheck === undefined || selfCheck.score > bestSelfCheck.score) {
			bestBars = draft.bars;
			bestSelfCheck = selfCheck;
			bestNotes = draft.sectionNotes;
		}

		if (selfCheck.passed) {
			break;
		}

		refinement = {
			previousAttempt: attempt,
			previousScore: selfCheck.score,
			previousBars: draft.bars,
			mismatchedBars: selfCheck.mismatchedBars,
			discrepancySummary: selfCheck.discrepancySummary,
		};
	}

	const chosenBars = bestBars ?? [];

	const chosenSelfCheck = bestSelfCheck ?? {
		sectionId: options.section.id,
		score: 0,
		chromaSimilarity: 0,
		onsetSimilarity: 0,
		pitchContourSimilarity: 0,
		passed: false,
		barScores: [],
		mismatchedBars: [],
		discrepancySummary: "Self-check did not produce a score.",
		synthMode: "ts-plucked" as const,
	};

	const scoreByBar = new Map(chosenSelfCheck.barScores.map((entry) => [entry.barNumber, entry]));

	const annotatedBars: TranscribedBarDraft[] = chosenBars.map((bar) => {
		const barCheck = scoreByBar.get(bar.barNumber);
		const barScore = barCheck?.score ?? chosenSelfCheck.score;
		const lowSelfCheck = barScore < minScore;
		const needsHumanReview = bar.needsHumanReview || lowSelfCheck || bar.confidence < reviewThreshold;

		const reviewNotes =
			lowSelfCheck && barCheck !== undefined
				? [...bar.reviewNotes, `Self-check: ${barCheck.summary}`]
				: bar.reviewNotes;

		return {
			...bar,
			selfCheckScore: barScore,
			verified: false,
			needsHumanReview,
			reviewNotes,
		};
	});

	const firstBar = annotatedBars[0]?.barNumber ?? options.section.startBar;
	const lastBar = annotatedBars[annotatedBars.length - 1]?.barNumber ?? firstBar;

	return {
		sectionId: options.section.id,
		label: options.section.label,
		startSec: options.section.startSec,
		endSec: options.section.endSec,
		startBar: firstBar,
		endBar: lastBar,
		attempts: attemptsRun,
		selfCheck: chosenSelfCheck,
		bars: annotatedBars,
		grounding: options.grounding,
		reviewNotes: bestNotes,
	};
}

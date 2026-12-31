import type { JsonValue } from "@earendil-works/pi-roam/v1";
import { HumanAuthorshipError, type MetricProvenance, type MixReport, type MixReportCallout } from "../domain/index.ts";
import { chordSymbolToMidiNotes } from "../visual-sdk/synth.ts";
import type {
	ChordCardItem,
	CoverPipelinePayload,
	CoverPipelineStep,
	CoverPipelineStepId,
	CoverPipelineStepStatus,
	LearnHarnessCheckCardData,
	MixDiagnosticCallout,
	MixDiagnosticCardData,
	QuickChipItem,
	RecordedTakeContext,
} from "./types.ts";

export const COVER_PIPELINE_STEP_ORDER: readonly CoverPipelineStepId[] = [
	"yt_dlp",
	"allin1",
	"stems",
	"ffmpeg",
	"transcription",
	"self_check",
];

export const DEFAULT_QUICK_CHIPS: readonly QuickChipItem[] = [
	{
		id: "slow-75",
		label: "Slow to 75%",
		prompt: "Slow playback to 75% tempo so I can lock in the fingering.",
	},
	{
		id: "loop-12-16",
		label: "Loop bar 12–16",
		prompt: "Loop bars 12–16 and highlight the voice-leading transition.",
	},
	{
		id: "check-timing",
		label: "Check my timing",
		prompt: "Check my timing on the last passage and note where I rush or drag.",
	},
	{
		id: "explain-turnaround",
		label: "Explain this turnaround",
		prompt: "Explain the harmonic function of this turnaround in context.",
	},
	{
		id: "transcribe-take",
		label: "Transcribe my recorded take",
		prompt: "Transcribe my recorded take into chords and staff notation without inventing new material.",
	},
];

// Matches offers/requests to generate, write, rewrite, or suggest lyrics, melodies, or harmonies.
// Explicitly allows transcribing/charting the user's own recorded audio takes.
const FORBIDDEN_AUTHORSHIP_PATTERNS: readonly RegExp[] = [
	/\b(write|rewrite|generate|compose|invent|suggest|propose|draft)\b[^.!?\n]{0,40}\b(lyrics?|melod(?:y|ies)|harmon(?:y|ies)|chord progression|chorus|verse|bridge)\b/i,
	/\bai[\s-]*(lyrics?|melod(?:y|ies)|harmon(?:y|ies)|songwrit(?:ing|er)|composition)\b/i,
	/\b(escreva|reescreva|gere|componha|sugira|invente)\b[^.!?\n]{0,40}\b(letra|melodia|harmonia|refr[aã]o|estrofe)\b/i,
];

const ALLOWED_OWN_TAKE_TRANSCRIPTION =
	/\b(transcrib(?:e|ing)|chart(?:ing)?|transcrev(?:a|er))\b[^.!?\n]{0,40}\b(my|own|recorded|meu|minha)\b/i;

export function assertMusicSessionGuardrail(text: string, fieldName = "session content"): void {
	const trimmed = text.trim();

	if (trimmed.length === 0) {
		return;
	}

	if (ALLOWED_OWN_TAKE_TRANSCRIPTION.test(trimmed)) {
		return;
	}

	for (const pattern of FORBIDDEN_AUTHORSHIP_PATTERNS) {
		if (pattern.test(trimmed)) {
			throw new HumanAuthorshipError(
				fieldName,
				`violates Tom's human-only composition authorship guardrail: "${trimmed}"`,
			);
		}
	}
}

export function validateQuickChipsGuardrail(chips: readonly QuickChipItem[]): void {
	for (const chip of chips) {
		assertMusicSessionGuardrail(chip.label, `quick chip "${chip.id}" label`);
		assertMusicSessionGuardrail(chip.prompt, `quick chip "${chip.id}" prompt`);
	}
}

const STEP_STATUS_ICON: Readonly<Record<CoverPipelineStepStatus, string>> = {
	pending: "○",
	running: "◔",
	done: "✓",
	warn: "!",
	error: "✕",
};

export function formatCoverPipelineStep(step: CoverPipelineStep): string {
	const icon = STEP_STATUS_ICON[step.status];
	const detail = step.detail !== undefined && step.detail.trim().length > 0 ? ` (${step.detail.trim()})` : "";

	return `${icon} ${step.label}${detail}`;
}

export interface CoverPipelineSummary {
	readonly completedSteps: number;
	readonly totalSteps: number;
	readonly averageScore: number | null;
	readonly flaggedBarsCount: number;
	readonly statusLabel: string;
}

export function summarizeCoverPipeline(payload: CoverPipelinePayload): CoverPipelineSummary {
	const totalSteps = payload.steps.length;
	const completedSteps = payload.steps.filter((step) => step.status === "done" || step.status === "warn").length;

	const averageScore =
		payload.sectionScores.length === 0
			? null
			: Math.round(
					(payload.sectionScores.reduce((sum, item) => sum + item.score, 0) / payload.sectionScores.length) * 100,
				) / 100;

	const computedFlagged = payload.sectionScores.reduce((sum, item) => sum + item.flaggedBars.length, 0);
	const flaggedBarsCount = Math.max(payload.flaggedBarsCount, computedFlagged);

	let statusLabel: string;

	if (payload.status === "done") {
		statusLabel = "Cover Pipeline Complete";
	} else if (payload.status === "error") {
		statusLabel = "Cover Pipeline Needs Attention";
	} else {
		statusLabel = `Cover Pipeline Running (${String(completedSteps)}/${String(totalSteps)})`;
	}

	return {
		completedSteps,
		totalSteps,
		averageScore,
		flaggedBarsCount,
		statusLabel,
	};
}

export interface LearnHarnessGradeResult {
	readonly correct: boolean;
	readonly selectedOptionId: string;
	readonly feedback: string;
	readonly canMarkHeld: boolean;
}

export function gradeLearnHarnessCheck(
	card: LearnHarnessCheckCardData,
	selectedOptionId: string,
): LearnHarnessGradeResult {
	const picked = card.options.find((opt) => opt.id === selectedOptionId);
	const correctOpt = card.options.find((opt) => opt.id === card.correctOptionId);
	const correct = selectedOptionId === card.correctOptionId;

	if (picked === undefined) {
		return {
			correct: false,
			selectedOptionId,
			feedback: "Select an answer option to check your understanding.",
			canMarkHeld: false,
		};
	}

	if (correct) {
		return {
			correct: true,
			selectedOptionId,
			feedback: picked.explanation ?? "Correct — you can mark this concept Held.",
			canMarkHeld: true,
		};
	}

	const hint =
		picked.explanation ??
		(correctOpt !== undefined
			? `Not quite. Listen again and compare with: "${correctOpt.label}".`
			: "Not quite. Listen again and try another option.");

	return {
		correct: false,
		selectedOptionId,
		feedback: hint,
		canMarkHeld: false,
	};
}

const CALLOUT_PRIORITY: Readonly<Record<MixReportCallout["kind"], number>> = {
	resonance: 0,
	dip: 1,
	clipping: 2,
	"mono-compatibility": 3,
	"dc-offset": 4,
};

function selectTopCallout(report: MixReport): MixDiagnosticCallout | undefined {
	const callouts = report.metrics.callouts ?? [];

	if (callouts.length > 0) {
		const sorted = [...callouts].sort((a, b) => {
			const prio = CALLOUT_PRIORITY[a.kind] - CALLOUT_PRIORITY[b.kind];

			if (prio !== 0) {
				return prio;
			}

			return Math.abs(b.deltaDb ?? 0) - Math.abs(a.deltaDb ?? 0);
		});

		const top = sorted[0];

		if (top !== undefined) {
			return {
				kind: top.kind,
				...(top.frequencyHz !== undefined ? { frequencyHz: top.frequencyHz } : {}),
				title: top.title,
				detail: top.detail,
				...(top.deltaDb !== undefined ? { deltaDb: top.deltaDb } : {}),
				severity: top.severity,
				provenance: top.provenance,
			};
		}
	}

	const flaggedBands = report.metrics.spectrumBands
		.filter((band) => band.kind === "resonance" || band.kind === "dip")
		.sort((a, b) => Math.abs(b.deltaDb ?? 0) - Math.abs(a.deltaDb ?? 0));

	const topBand = flaggedBands[0];

	if (topBand === undefined) {
		return undefined;
	}

	const kind = topBand.kind === "resonance" ? "resonance" : "dip";
	const delta = topBand.deltaDb ?? 0;
	const signedDelta = `${delta > 0 ? "+" : ""}${delta.toFixed(1)} dB`;

	return {
		kind,
		frequencyHz: topBand.frequencyHz,
		title:
			kind === "resonance"
				? `${String(Math.round(topBand.frequencyHz))} Hz resonance (${signedDelta})`
				: `${String(Math.round(topBand.frequencyHz))} Hz dip (${signedDelta})`,
		detail:
			kind === "resonance"
				? `Measured buildup around ${String(Math.round(topBand.frequencyHz))} Hz relative to reference.`
				: `Measured dip around ${String(Math.round(topBand.frequencyHz))} Hz relative to reference.`,
		deltaDb: delta,
		severity: Math.abs(delta) >= 3 ? "warn" : "info",
		provenance: topBand.provenance,
	};
}

export function toMixDiagnosticCardData(report: MixReport, title?: string): MixDiagnosticCardData {
	const topCallout = selectTopCallout(report);
	const correlation = report.metrics.stereoCorrelation ?? { value: 1.0, provenance: "derived" as MetricProvenance };

	return {
		id: report.id,
		...(title !== undefined ? { title } : {}),
		bouncePath: report.bouncePath,
		...(report.referencePath !== undefined ? { referencePath: report.referencePath } : {}),
		integratedLufs: {
			value: report.metrics.integratedLufs.value,
			unit: report.metrics.integratedLufs.unit ?? "LUFS",
			provenance: report.metrics.integratedLufs.provenance,
		},
		truePeakDbtp: {
			value: report.metrics.truePeakDbtp.value,
			unit: report.metrics.truePeakDbtp.unit ?? "dBTP",
			provenance: report.metrics.truePeakDbtp.provenance,
		},
		stereoCorrelation: {
			value: correlation.value,
			provenance: correlation.provenance,
		},
		...(topCallout !== undefined ? { topCallout } : {}),
	};
}

export function formatSessionTimer(elapsedSec: number): string {
	const safeSec = Math.max(0, Math.floor(elapsedSec));
	const hours = Math.floor(safeSec / 3600);
	const mins = Math.floor((safeSec % 3600) / 60);
	const secs = safeSec % 60;

	if (hours > 0) {
		return `${String(hours)}h ${String(mins).padStart(2, "0")}m`;
	}

	if (mins > 0) {
		return `${String(mins)}m ${String(secs).padStart(2, "0")}s`;
	}

	return `0m ${String(secs).padStart(2, "0")}s`;
}

export function formatTakeAttachmentNote(take: RecordedTakeContext): string {
	const sec = Math.max(0.1, Math.round(take.durationSec * 10) / 10).toFixed(1);
	const note = take.note.trim().length > 0 ? ` — ${take.note.trim()}` : "";

	return `[Recorded take ${take.id} · ${sec}s · ${take.mimeType}${note}]`;
}

// Converts a MIDI note number to an alphaTex guitar fret.string coordinate (standard tuning E2-A2-D3-G3-B3-E4).
const GUITAR_OPEN_STRINGS_MIDI = [64, 59, 55, 50, 45, 40] as const;

function midiToAlphaTexFretString(midi: number): string {
	for (let idx = 0; idx < GUITAR_OPEN_STRINGS_MIDI.length; idx += 1) {
		const openMidi = GUITAR_OPEN_STRINGS_MIDI[idx];

		if (openMidi !== undefined && midi >= openMidi && midi <= openMidi + 12) {
			return `${String(midi - openMidi)}.${String(idx + 1)}`;
		}
	}

	const fallbackFret = Math.max(0, Math.min(15, midi - 52));

	return `${String(fallbackFret)}.3`;
}

export function buildDefaultAlphaTexForChords(chords: readonly ChordCardItem[], tempoBpm = 92): string {
	const safeBpm = Math.max(40, Math.min(240, Math.round(tempoBpm)));

	if (chords.length === 0) {
		return `\\tempo ${String(safeBpm)}\n.\n:2 0.4 2.4 |`;
	}

	const bars = chords.map((item) => {
		let midiNotes: number[];

		try {
			midiNotes = chordSymbolToMidiNotes(item.symbol, 3).slice(0, 4);
		} catch {
			midiNotes = [50, 53, 57, 60];
		}

		const chordNotes = midiNotes.map(midiToAlphaTexFretString).join(" ");
		const safeSymbol = item.symbol.replace(/"/gu, "'");

		return `(${chordNotes}).2{ch "${safeSymbol}"} (${chordNotes}).2`;
	});

	return `\\tempo ${String(safeBpm)}\n.\n${bars.join(" | ")} |`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCoverPipelinePayload(raw: JsonValue | string | undefined): CoverPipelinePayload | null {
	let candidate: unknown = raw;

	if (typeof candidate === "string") {
		try {
			candidate = JSON.parse(candidate) as unknown;
		} catch {
			return null;
		}
	}

	if (!isObjectRecord(candidate)) {
		return null;
	}

	if (
		typeof candidate["jobId"] !== "string" ||
		typeof candidate["songTitle"] !== "string" ||
		!Array.isArray(candidate["steps"])
	) {
		return null;
	}

	const statusRaw = candidate["status"];

	const status: CoverPipelinePayload["status"] =
		statusRaw === "running" || statusRaw === "done" || statusRaw === "error" ? statusRaw : "running";

	const steps: CoverPipelineStep[] = [];

	for (const item of candidate["steps"]) {
		if (!isObjectRecord(item) || typeof item["id"] !== "string" || typeof item["label"] !== "string") {
			continue;
		}

		const stepStatus = item["status"];

		const normalizedStatus: CoverPipelineStepStatus =
			stepStatus === "pending" ||
			stepStatus === "running" ||
			stepStatus === "done" ||
			stepStatus === "warn" ||
			stepStatus === "error"
				? stepStatus
				: "pending";

		steps.push({
			id: item["id"] as CoverPipelineStepId,
			label: item["label"],
			...(typeof item["detail"] === "string" ? { detail: item["detail"] } : {}),
			status: normalizedStatus,
		});
	}

	const sectionScores = Array.isArray(candidate["sectionScores"])
		? candidate["sectionScores"]
				.filter(
					(sec): sec is Record<string, unknown> =>
						isObjectRecord(sec) &&
						typeof sec["label"] === "string" &&
						typeof sec["startBar"] === "number" &&
						typeof sec["endBar"] === "number" &&
						typeof sec["score"] === "number",
				)
				.map((sec) => ({
					label: sec["label"] as string,
					startBar: sec["startBar"] as number,
					endBar: sec["endBar"] as number,
					score: sec["score"] as number,
					flaggedBars: Array.isArray(sec["flaggedBars"])
						? sec["flaggedBars"].filter((bar): bar is number => typeof bar === "number")
						: [],
				}))
		: [];

	const flaggedBarsCount =
		typeof candidate["flaggedBarsCount"] === "number"
			? candidate["flaggedBarsCount"]
			: sectionScores.reduce((sum, sec) => sum + sec.flaggedBars.length, 0);

	const stageTarget =
		candidate["stageTarget"] === "guitar" ||
		candidate["stageTarget"] === "piano" ||
		candidate["stageTarget"] === "vocal"
			? candidate["stageTarget"]
			: undefined;

	return {
		jobId: candidate["jobId"],
		songTitle: candidate["songTitle"],
		...(typeof candidate["artist"] === "string" ? { artist: candidate["artist"] } : {}),
		...(typeof candidate["sourceUrl"] === "string" ? { sourceUrl: candidate["sourceUrl"] } : {}),
		...(typeof candidate["bpm"] === "number" ? { bpm: candidate["bpm"] } : {}),
		...(typeof candidate["key"] === "string" ? { key: candidate["key"] } : {}),
		status,
		steps,
		sectionScores,
		flaggedBarsCount,
		...(stageTarget !== undefined ? { stageTarget } : {}),
	};
}

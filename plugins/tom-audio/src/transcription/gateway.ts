import {
	DEFAULT_GATEWAY_ALIAS,
	DEFAULT_REVIEW_CONFIDENCE_THRESHOLD,
	type GatewayAttachment,
	type GatewayModelClient,
	type SectionGroundingContext,
	type SectionRefinementFeedback,
	type SectionTranscriptionInput,
	type TimeSignature,
	type TranscribedBarDraft,
	TranscriptionError,
} from "./types.ts";

export interface TranscribeSectionWithGatewayOptions {
	readonly client: GatewayModelClient;
	readonly gatewayAlias?: string;
	readonly section: SectionTranscriptionInput;
	readonly grounding?: SectionGroundingContext;
	readonly refinement?: SectionRefinementFeedback;
	readonly attempt?: number;
	readonly reviewConfidenceThreshold?: number;
}

export interface GatewaySectionTranscriptionResult {
	readonly bars: readonly TranscribedBarDraft[];
	readonly sectionNotes: readonly string[];
	readonly model?: string;
}

const DEFAULT_TIME_SIGNATURE: TimeSignature = { numerator: 4, denominator: 4 };

export function buildSectionTranscriptionSystemPrompt(): string {
	return [
		"You are a precision music transcription assistant for Tom.",
		"Transcribe ONLY what is played in the provided audio/video section. Never invent, embellish, or rewrite musical material.",
		"Every transcribed bar is a draft for human review.",
		"Return STRICT JSON matching this exact schema (no prose outside JSON):",
		"{",
		'  "bars": [',
		"    {",
		'      "barNumber": 1,',
		'      "alphaTex": "0.6.4 2.5.4 2.4.4 1.3.4",',
		'      "confidence": 0.88,',
		'      "reviewNotes": ["Verify position at fret 5 vs open string"]',
		"    }",
		"  ],",
		'  "sectionNotes": ["Optional section-level observation"]',
		"}",
		"Do not include trailing barline '|' characters inside each bar's alphaTex string.",
	].join("\n");
}

export function buildSectionTranscriptionUserPrompt(
	section: SectionTranscriptionInput,
	grounding?: SectionGroundingContext,
	refinement?: SectionRefinementFeedback,
): string {
	const ts = section.timeSignature ?? DEFAULT_TIME_SIGNATURE;

	const lines: string[] = [
		`Section: ${section.label} (id: ${section.id})`,
		`Time window: ${section.startSec.toFixed(3)}s to ${section.endSec.toFixed(3)}s`,
		`Start bar: ${String(section.startBar)}`,
		`Instrument: ${section.instrument}`,
		`BPM: ${section.bpm.toFixed(2)}`,
		`Time signature: ${String(ts.numerator)}/${String(ts.denominator)}`,
	];

	if (section.key !== undefined) {
		lines.push(`Key: ${section.key}`);
	}

	if (section.tuning !== undefined && section.tuning.length > 0) {
		lines.push(`Tuning (string 1 to N): ${section.tuning.join(" ")}`);
	}

	if (section.capo !== undefined && section.capo > 0) {
		lines.push(`Capo: fret ${String(section.capo)}`);
	}

	if (section.downbeats.length > 0) {
		lines.push(`Downbeats (sec): ${section.downbeats.map((d) => d.toFixed(3)).join(", ")}`);
	}

	if (grounding?.symbolicHints !== undefined) {
		const sym = grounding.symbolicHints;

		lines.push(
			"",
			`Symbolic grounding (${sym.source}, confidence ${sym.confidence.toFixed(2)}):`,
			...(sym.alphaTexHint !== undefined ? [`  alphaTex hint: ${sym.alphaTexHint}`] : []),
			`  detected note events: ${String(sym.notes.length)}`,
		);

		const sampleNotes = sym.notes.slice(0, 24).map((n) => {
			const pos = n.string !== undefined && n.fret !== undefined ? ` (${String(n.fret)}.${String(n.string)})` : "";

			return `${n.startSec.toFixed(2)}s:midi=${String(n.midi)}${pos}`;
		});

		if (sampleNotes.length > 0) {
			lines.push(`  sample events: ${sampleNotes.join(", ")}`);
		}
	}

	if (grounding?.handPositionHints !== undefined) {
		const hand = grounding.handPositionHints;

		lines.push("", `Hand/fret position grounding (${hand.source}, confidence ${hand.confidence.toFixed(2)}):`);

		for (const hint of hand.hints.slice(0, 16)) {
			const barPart = hint.bar !== undefined ? `bar ${String(hint.bar)}` : `${hint.timeSec.toFixed(2)}s`;

			let fretPart = "hand visible";

			if (hint.fretRange !== undefined) {
				fretPart = `frets ${String(hint.fretRange[0])}-${String(hint.fretRange[1])}`;
			} else if (hint.positionFret !== undefined) {
				fretPart = `position fret ${String(hint.positionFret)}`;
			}

			const notePart = hint.notes !== undefined ? ` (${hint.notes})` : "";
			lines.push(`  - ${barPart}: ${fretPart}${notePart}`);
		}
	}

	if (refinement !== undefined) {
		lines.push(
			"",
			`SELF-CHECK REFINEMENT (previous attempt ${String(refinement.previousAttempt)} scored ${refinement.previousScore.toFixed(3)}):`,
			`Discrepancy summary: ${refinement.discrepancySummary}`,
			"Mismatched bars to fix:",
		);

		for (const mismatch of refinement.mismatchedBars) {
			lines.push(
				`  - Bar ${String(mismatch.barNumber)} (score ${mismatch.score.toFixed(3)}, chroma ${mismatch.chromaSimilarity.toFixed(2)}, onset ${mismatch.onsetSimilarity.toFixed(2)}, pitch ${mismatch.pitchContourSimilarity.toFixed(2)}): ${mismatch.summary}`,
			);
		}

		lines.push("Previous draft bars for reference:");

		for (const prev of refinement.previousBars) {
			lines.push(`  - Bar ${String(prev.barNumber)}: ${prev.alphaTex}`);
		}

		lines.push("Refine the mismatched bars to match the isolated instrument stem while preserving accurate bars.");
	}

	return lines.join("\n");
}

export function buildSectionAttachments(section: SectionTranscriptionInput): readonly GatewayAttachment[] {
	const attachments: GatewayAttachment[] = [{ kind: "audio", path: section.audioClipPath, label: "section-audio" }];

	if (section.stemAudioPath !== undefined && section.stemAudioPath !== section.audioClipPath) {
		attachments.push({ kind: "audio", path: section.stemAudioPath, label: `${section.instrument}-stem` });
	}

	if (section.videoClipPath !== undefined) {
		attachments.push({ kind: "video", path: section.videoClipPath, label: "section-video" });
	}

	if (section.fretboardCropPath !== undefined) {
		attachments.push({ kind: "video", path: section.fretboardCropPath, label: "fretboard-crop" });
	}

	if (section.keyframePaths !== undefined) {
		for (const framePath of section.keyframePaths) {
			attachments.push({ kind: "image", path: framePath, label: "keyframe" });
		}
	}

	return attachments;
}

function extractJsonText(raw: string): string {
	const trimmed = raw.trim();
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);

	if (fenced?.[1] !== undefined) {
		return fenced[1].trim();
	}

	const firstBrace = trimmed.indexOf("{");
	const lastBrace = trimmed.lastIndexOf("}");

	if (firstBrace >= 0 && lastBrace > firstBrace) {
		return trimmed.slice(firstBrace, lastBrace + 1);
	}

	return trimmed;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampUnit(value: number): number {
	return Math.max(0, Math.min(1, value));
}

function normalizeBarAlphaTex(raw: string): string {
	return raw.trim().replace(/\|+$/, "").trim();
}

function computeBarTimeWindow(
	section: SectionTranscriptionInput,
	barOffset: number,
	totalBars: number,
): { readonly startSec: number; readonly endSec: number } {
	const ts = section.timeSignature ?? DEFAULT_TIME_SIGNATURE;
	const barDurationFallback = (60 / Math.max(1, section.bpm)) * (4 / ts.denominator) * ts.numerator;
	const downbeatStart = section.downbeats[barOffset];
	const downbeatEnd = section.downbeats[barOffset + 1];

	if (downbeatStart !== undefined) {
		const endSec =
			downbeatEnd ??
			(barOffset === totalBars - 1
				? Math.max(downbeatStart + 0.1, section.endSec)
				: downbeatStart + barDurationFallback);

		return { startSec: downbeatStart, endSec };
	}

	const startSec = section.startSec + barOffset * barDurationFallback;

	const endSec =
		barOffset === totalBars - 1 ? Math.max(startSec + 0.1, section.endSec) : startSec + barDurationFallback;

	return { startSec, endSec };
}

export function parseGatewayTranscriptionResponse(
	rawText: string,
	section: SectionTranscriptionInput,
	reviewConfidenceThreshold: number = DEFAULT_REVIEW_CONFIDENCE_THRESHOLD,
): GatewaySectionTranscriptionResult {
	let parsed: unknown;

	try {
		parsed = JSON.parse(extractJsonText(rawText));
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);

		throw new TranscriptionError(`Gateway returned invalid JSON for section "${section.id}": ${msg}`);
	}

	if (!isRecord(parsed) || !Array.isArray(parsed["bars"]) || parsed["bars"].length === 0) {
		throw new TranscriptionError(`Gateway response for section "${section.id}" is missing a non-empty "bars" array.`);
	}

	const rawBars = parsed["bars"];
	const bars: TranscribedBarDraft[] = [];

	rawBars.forEach((item, index) => {
		if (!isRecord(item)) {
			throw new TranscriptionError(`Gateway bar entry at index ${String(index)} is not an object.`);
		}

		const alphaTexRaw = item["alphaTex"];

		if (typeof alphaTexRaw !== "string" || normalizeBarAlphaTex(alphaTexRaw).length === 0) {
			throw new TranscriptionError(`Gateway bar entry at index ${String(index)} has empty alphaTex.`);
		}

		const rawBarNum = item["barNumber"];

		const barNumber =
			typeof rawBarNum === "number" && Number.isInteger(rawBarNum) && rawBarNum >= 1
				? rawBarNum
				: section.startBar + index;

		const rawConfidence = item["confidence"];

		const confidence =
			typeof rawConfidence === "number" && Number.isFinite(rawConfidence) ? clampUnit(rawConfidence) : 0.6;

		const reviewNotes = Array.isArray(item["reviewNotes"])
			? item["reviewNotes"].filter((note): note is string => typeof note === "string" && note.trim().length > 0)
			: [];

		const window = computeBarTimeWindow(section, index, rawBars.length);

		bars.push({
			barNumber,
			sectionId: section.id,
			sectionLabel: section.label,
			alphaTex: normalizeBarAlphaTex(alphaTexRaw),
			confidence,
			verified: false,
			needsHumanReview: confidence < reviewConfidenceThreshold,
			reviewNotes,
			startSec: window.startSec,
			endSec: window.endSec,
		});
	});

	const sectionNotes = Array.isArray(parsed["sectionNotes"])
		? parsed["sectionNotes"].filter((note): note is string => typeof note === "string" && note.trim().length > 0)
		: [];

	return { bars, sectionNotes };
}

export async function transcribeSectionWithGateway(
	options: TranscribeSectionWithGatewayOptions,
): Promise<GatewaySectionTranscriptionResult> {
	const alias = (options.gatewayAlias ?? DEFAULT_GATEWAY_ALIAS).trim();

	if (alias.length === 0) {
		throw new TranscriptionError("gatewayAlias must be a non-empty Pi Roam Gateway alias.");
	}

	const systemPrompt = buildSectionTranscriptionSystemPrompt();
	const userPrompt = buildSectionTranscriptionUserPrompt(options.section, options.grounding, options.refinement);
	const attachments = buildSectionAttachments(options.section);

	const response = await options.client.complete({
		alias,
		systemPrompt,
		userPrompt,
		attachments,
		sectionId: options.section.id,
		attempt: options.attempt ?? 1,
	});

	const parsed = parseGatewayTranscriptionResponse(
		response.text,
		options.section,
		options.reviewConfidenceThreshold ?? DEFAULT_REVIEW_CONFIDENCE_THRESHOLD,
	);

	return {
		...parsed,
		...(response.model !== undefined ? { model: response.model } : {}),
	};
}

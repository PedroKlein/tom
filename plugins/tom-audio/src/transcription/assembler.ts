import {
	assertSafeSegment,
	readJsonIfExists,
	resolveInsideDir,
	writeFileAtomic,
	writeJsonAtomic,
} from "../fs-utils.ts";
import type {
	SectionTranscriptionDraft,
	TimeSignature,
	TranscribedBarDraft,
	TranscriptionDraftReport,
	TranscriptionInstrument,
	TranscriptionSyncPoint,
} from "./types.ts";

export interface AssembleAlphaTexOptions {
	readonly title: string;
	readonly artist?: string;
	readonly instrument: TranscriptionInstrument;
	readonly bpm: number;
	readonly timeSignature: TimeSignature;
	readonly tuning?: readonly string[];
	readonly capo?: number;
	readonly bars: readonly TranscribedBarDraft[];
}

export interface AssembledScoreResult {
	readonly alphaTex: string;
	readonly syncPoints: readonly TranscriptionSyncPoint[];
}

function escapeAlphaTexString(value: string): string {
	return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function instrumentDirective(instrument: TranscriptionInstrument): string {
	switch (instrument) {
		case "guitar":
			return "\\instrument 24";
		case "piano":
			return "\\instrument 0";
		case "bass":
			return "\\instrument 32";
		case "vocals":
			return "\\instrument 52";
		case "other":
			return "\\instrument 0";
	}
}

export function buildSyncPoints(
	bars: readonly TranscribedBarDraft[],
	bpm: number,
	ts: TimeSignature,
): readonly TranscriptionSyncPoint[] {
	const barDurationFallback = (60 / Math.max(1, bpm)) * (4 / ts.denominator) * ts.numerator;
	const sorted = [...bars].sort((a, b) => a.barNumber - b.barNumber);

	return sorted.map((bar, index) => ({
		bar: bar.barNumber,
		beat: 1,
		timeSec: Number((bar.startSec ?? index * barDurationFallback).toFixed(3)),
	}));
}

export function assembleAlphaTexScore(options: AssembleAlphaTexOptions): AssembledScoreResult {
	const sortedBars = [...options.bars].sort((a, b) => a.barNumber - b.barNumber);

	const headerLines: string[] = [
		`\\title "${escapeAlphaTexString(options.title)}"`,
		...(options.artist !== undefined && options.artist.trim().length > 0
			? [`\\artist "${escapeAlphaTexString(options.artist)}"`]
			: []),
		`\\tempo ${String(Math.round(options.bpm))}`,
		".",
		instrumentDirective(options.instrument),
		`\\ts ${String(options.timeSignature.numerator)} ${String(options.timeSignature.denominator)}`,
	];

	if (
		options.tuning !== undefined &&
		options.tuning.length > 0 &&
		(options.instrument === "guitar" || options.instrument === "bass")
	) {
		headerLines.push(`\\tuning ${options.tuning.join(" ")}`);
	}

	if (options.capo !== undefined && options.capo > 0) {
		headerLines.push(`\\capo ${String(options.capo)}`);
	}

	const bodyLines: string[] = [];
	let currentSectionId: string | undefined;

	for (const bar of sortedBars) {
		const isNewSection = bar.sectionId !== currentSectionId;

		if (isNewSection) {
			currentSectionId = bar.sectionId;
			bodyLines.push(`\\section "${escapeAlphaTexString(bar.sectionLabel)}" ${bar.alphaTex} |`);
		} else {
			bodyLines.push(`${bar.alphaTex} |`);
		}
	}

	const alphaTex = `${headerLines.join("\n")}\n${bodyLines.join("\n")}\n`;
	const syncPoints = buildSyncPoints(sortedBars, options.bpm, options.timeSignature);

	return { alphaTex, syncPoints };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractExistingVerifiedBars(raw: unknown): Map<number, TranscribedBarDraft> {
	const verifiedMap = new Map<number, TranscribedBarDraft>();

	if (!isRecord(raw) || !Array.isArray(raw["bars"])) {
		return verifiedMap;
	}

	for (const item of raw["bars"]) {
		if (!isRecord(item) || item["verified"] !== true) {
			continue;
		}

		const barNumber = item["barNumber"];
		const alphaTex = item["alphaTex"];

		if (typeof barNumber !== "number" || !Number.isInteger(barNumber) || typeof alphaTex !== "string") {
			continue;
		}

		const sectionId = typeof item["sectionId"] === "string" ? item["sectionId"] : "verified";
		const sectionLabel = typeof item["sectionLabel"] === "string" ? item["sectionLabel"] : "Verified";
		const confidence = typeof item["confidence"] === "number" ? item["confidence"] : 1;
		const selfCheckScore = typeof item["selfCheckScore"] === "number" ? item["selfCheckScore"] : undefined;
		const startSec = typeof item["startSec"] === "number" ? item["startSec"] : undefined;
		const endSec = typeof item["endSec"] === "number" ? item["endSec"] : undefined;

		const reviewNotes = Array.isArray(item["reviewNotes"])
			? item["reviewNotes"].filter((n): n is string => typeof n === "string")
			: [];

		verifiedMap.set(barNumber, {
			barNumber,
			sectionId,
			sectionLabel,
			alphaTex,
			confidence,
			...(selfCheckScore !== undefined ? { selfCheckScore } : {}),
			verified: true,
			needsHumanReview: false,
			reviewNotes,
			...(startSec !== undefined ? { startSec } : {}),
			...(endSec !== undefined ? { endSec } : {}),
		});
	}

	return verifiedMap;
}

export interface MergeVerifiedBarsResult {
	readonly bars: readonly TranscribedBarDraft[];
	readonly preservedVerifiedBars: readonly number[];
}

export function mergeWithExistingVerifiedBars(
	newBars: readonly TranscribedBarDraft[],
	existingVerified: ReadonlyMap<number, TranscribedBarDraft>,
): MergeVerifiedBarsResult {
	const preserved: number[] = [];

	const merged = newBars.map((bar) => {
		const existing = existingVerified.get(bar.barNumber);

		if (existing?.verified === true) {
			preserved.push(bar.barNumber);

			return {
				...bar,
				alphaTex: existing.alphaTex,
				confidence: existing.confidence,
				verified: true,
				needsHumanReview: false,
				reviewNotes: existing.reviewNotes,
			};
		}

		return {
			...bar,
			verified: false,
		};
	});

	return {
		bars: merged,
		preservedVerifiedBars: preserved.sort((a, b) => a - b),
	};
}

function updateSectionsWithMergedBars(
	sections: readonly SectionTranscriptionDraft[],
	mergedBars: readonly TranscribedBarDraft[],
): readonly SectionTranscriptionDraft[] {
	const byBar = new Map(mergedBars.map((bar) => [bar.barNumber, bar]));

	return sections.map((section) => ({
		...section,
		bars: section.bars.map((bar) => byBar.get(bar.barNumber) ?? bar),
	}));
}

export interface PersistTranscriptionDraftOptions {
	readonly libraryDir: string;
	readonly songSlug: string;
	readonly report: TranscriptionDraftReport;
	readonly now?: () => Date;
}

export interface PersistTranscriptionDraftResult {
	readonly songDir: string;
	readonly scorePath: string;
	readonly draftReportPath: string;
	readonly alphaTex: string;
	readonly report: TranscriptionDraftReport;
	readonly preservedVerifiedBars: readonly number[];
}

export async function persistTranscriptionDraft(
	options: PersistTranscriptionDraftOptions,
): Promise<PersistTranscriptionDraftResult> {
	const safeSlug = assertSafeSegment(options.songSlug, "songSlug");
	const songDir = resolveInsideDir(options.libraryDir, "songs", safeSlug);
	const scorePath = resolveInsideDir(songDir, "score.alphatex");
	const draftReportPath = resolveInsideDir(songDir, "transcription-draft.json");

	const existingRaw = await readJsonIfExists(draftReportPath);
	const existingVerified = extractExistingVerifiedBars(existingRaw);

	const { bars: mergedBars, preservedVerifiedBars } = mergeWithExistingVerifiedBars(
		options.report.bars,
		existingVerified,
	);

	const mergedSections = updateSectionsWithMergedBars(options.report.sections, mergedBars);

	const assembled = assembleAlphaTexScore({
		title: options.report.title,
		...(options.report.artist !== undefined ? { artist: options.report.artist } : {}),
		instrument: options.report.instrument,
		bpm: options.report.bpm,
		timeSignature: options.report.timeSignature,
		...(options.report.tuning !== undefined ? { tuning: options.report.tuning } : {}),
		...(options.report.capo !== undefined ? { capo: options.report.capo } : {}),
		bars: mergedBars,
	});

	const timestamp = (options.now ?? (() => new Date()))().toISOString();

	const finalReport: TranscriptionDraftReport = {
		...options.report,
		songSlug: safeSlug,
		updatedAt: timestamp,
		verifiedBars: mergedBars.filter((b) => b.verified).map((b) => b.barNumber),
		flaggedBars: mergedBars.filter((b) => !b.verified && b.needsHumanReview).map((b) => b.barNumber),
		syncPoints: assembled.syncPoints,
		sections: mergedSections,
		bars: mergedBars,
	};

	await writeFileAtomic(scorePath, assembled.alphaTex);
	await writeJsonAtomic(draftReportPath, finalReport);

	return {
		songDir,
		scorePath,
		draftReportPath,
		alphaTex: assembled.alphaTex,
		report: finalReport,
		preservedVerifiedBars,
	};
}

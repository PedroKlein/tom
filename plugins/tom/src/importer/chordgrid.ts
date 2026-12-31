import type {
	FormAnalysisSection,
	FormHarmonicAnalysis,
	RhythmLane,
	RhythmStep,
	SongSection,
} from "../domain/index.ts";
import {
	type ChordQuality,
	type ChordSymbolStyle,
	formatChord,
	type ParsedChord,
	type ParsedNote,
	type PitchLetter,
	parseChord,
	parseNote,
} from "../i18n/index.ts";
import { sanitizeSlug } from "../store/index.ts";
import type { ChordGridBar, ChordGridBeat, ChordGridSection, ParsedChordGrid } from "./types.ts";

export interface ExtractedChordGridBlocks {
	readonly blocks: readonly string[];
	readonly bodyWithoutGrids: string;
}

export interface ParseChordGridOptions {
	readonly defaultMeter?: string;
	readonly defaultKey?: string;
	readonly defaultBpm?: number;
	readonly chordStyle?: ChordSymbolStyle;
}

export interface SongChordGridStructure {
	readonly sections: readonly SongSection[];
	readonly analysis: FormHarmonicAnalysis;
}

const FENCE_OPEN_RE = /^(`{3,})\s*chordgrid\s*$/i;
const STANDALONE_METER_RE = /^(\d{1,2})\/(\d{1,2})$/;
const METADATA_LINE_RE = /^(meter|time|compasso|beats|bpm|tempo|key|tom)\s*:\s*(.+)$/i;
const BRACKET_SECTION_RE = /^\[([^\]]+)\]$/;
const COLON_SECTION_RE = /^([^|:][^|]*?)\s*:$/;
const HEADING_SECTION_RE = /^#{1,6}\s+(.+?)\s*#*$/;
const BAR_DELIMITER_RE = /:\|:|\|:|:\||\|\||\|/g;
const REST_TOKENS = new Set(["n.c.", "nc", "-", "x"]);
const CONTINUATION_TOKENS = new Set(["/", "."]);

const PITCH_LETTER_PC: Readonly<Record<PitchLetter, number>> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

const MAJOR_DEGREES: readonly string[] = [
	"I",
	"bII",
	"II",
	"bIII",
	"III",
	"IV",
	"#IV",
	"V",
	"bVI",
	"VI",
	"bVII",
	"VII",
];

const MINOR_DEGREES: readonly string[] = [
	"I",
	"bII",
	"II",
	"III",
	"#III",
	"IV",
	"#IV",
	"V",
	"VI",
	"#VI",
	"VII",
	"#VII",
];

const LOWERCASE_QUALITIES = new Set<ChordQuality>([
	"min",
	"m7",
	"m9",
	"m11",
	"m13",
	"m6",
	"mMaj7",
	"madd9",
	"dim",
	"dim7",
	"m7b5",
]);

const ROMAN_SUFFIX_BY_QUALITY: Readonly<Record<ChordQuality, string>> = {
	maj: "",
	min: "",
	dim: "°",
	dim7: "°7",
	m7b5: "ø7",
	aug: "+",
	aug7: "+7",
	maj7: "maj7",
	maj9: "maj9",
	mMaj7: "(maj7)",
	"7": "7",
	"9": "9",
	"11": "11",
	"13": "13",
	m7: "7",
	m9: "9",
	m11: "11",
	m13: "13",
	"6": "6",
	m6: "6",
	"6/9": "6/9",
	sus4: "sus4",
	sus2: "sus2",
	"7sus4": "7sus4",
	add9: "add9",
	madd9: "add9",
	"5": "5",
};

export function extractChordGridBlocks(markdownBody: string): ExtractedChordGridBlocks {
	const lines = markdownBody.split(/\r?\n/);
	const blocks: string[] = [];
	const remaining: string[] = [];

	let activeFence: string | null = null;
	let currentBlock: string[] = [];

	for (const line of lines) {
		const trimmed = line.trim();

		if (activeFence === null) {
			const openMatch = FENCE_OPEN_RE.exec(trimmed);

			if (openMatch?.[1] !== undefined) {
				activeFence = openMatch[1];
				currentBlock = [];
				continue;
			}

			remaining.push(line);
			continue;
		}

		if (trimmed.startsWith(activeFence) && trimmed.slice(activeFence.length).trim() === "") {
			blocks.push(currentBlock.join("\n"));
			activeFence = null;
			currentBlock = [];
			continue;
		}

		currentBlock.push(line);
	}

	if (activeFence !== null && currentBlock.length > 0) {
		blocks.push(currentBlock.join("\n"));
	}

	return {
		blocks,
		bodyWithoutGrids: remaining.join("\n").trim(),
	};
}

function beatsFromMeter(meter: string): number {
	const match = STANDALONE_METER_RE.exec(meter.trim());

	if (match?.[1] === undefined) {
		return 4;
	}

	const numerator = Number.parseInt(match[1], 10);

	if (!Number.isFinite(numerator) || numerator < 1) {
		return 4;
	}

	return numerator;
}

function roundBeats(value: number): number {
	return Math.round(value * 1000) / 1000;
}

function parseBarTokens(
	rawBar: string,
	beatsPerBar: number,
	previousBar: ChordGridBar | undefined,
	chordStyle: ChordSymbolStyle,
	unrecognizedTokens: string[],
): { readonly chords: readonly ChordGridBeat[]; readonly isRepeatPreviousBar: boolean } {
	const trimmed = rawBar.trim();

	if (trimmed === "%") {
		if (previousBar !== undefined) {
			return {
				chords: previousBar.chords,
				isRepeatPreviousBar: true,
			};
		}

		return {
			chords: [],
			isRepeatPreviousBar: true,
		};
	}

	const tokens = trimmed.split(/\s+/).filter((token) => token.length > 0);

	if (tokens.length === 0) {
		return { chords: [], isRepeatPreviousBar: false };
	}

	const beatsEach = roundBeats(beatsPerBar / tokens.length);
	const chords: ChordGridBeat[] = [];
	let lastChord: ParsedChord | null = null;
	let lastNormalized: string | undefined;

	for (const token of tokens) {
		const lower = token.toLowerCase();

		if (CONTINUATION_TOKENS.has(token)) {
			chords.push({
				raw: token,
				chord: lastChord,
				...(lastNormalized !== undefined ? { normalized: lastNormalized } : {}),
				isRest: false,
				isContinuation: true,
				beats: beatsEach,
			});

			continue;
		}

		if (REST_TOKENS.has(lower)) {
			lastChord = null;
			lastNormalized = undefined;

			chords.push({
				raw: token,
				chord: null,
				isRest: true,
				isContinuation: false,
				beats: beatsEach,
			});

			continue;
		}

		const parsed = parseChord(token);

		if (parsed !== null) {
			const normalized = formatChord(parsed, { style: chordStyle });
			lastChord = parsed;
			lastNormalized = normalized;

			chords.push({
				raw: token,
				chord: parsed,
				normalized,
				isRest: false,
				isContinuation: false,
				beats: beatsEach,
			});

			continue;
		}

		unrecognizedTokens.push(token);

		chords.push({
			raw: token,
			chord: null,
			isRest: false,
			isContinuation: false,
			beats: beatsEach,
		});
	}

	return { chords, isRepeatPreviousBar: false };
}

interface BarDelimiterToken {
	readonly kind: "delimiter" | "segment";
	readonly value: string;
}

function tokenizeBarLine(line: string): BarDelimiterToken[] {
	const tokens: BarDelimiterToken[] = [];
	let lastIndex = 0;

	BAR_DELIMITER_RE.lastIndex = 0;

	for (let match = BAR_DELIMITER_RE.exec(line); match !== null; match = BAR_DELIMITER_RE.exec(line)) {
		if (match.index > lastIndex) {
			tokens.push({ kind: "segment", value: line.slice(lastIndex, match.index) });
		}

		tokens.push({ kind: "delimiter", value: match[0] });
		lastIndex = match.index + match[0].length;
	}

	if (lastIndex < line.length) {
		tokens.push({ kind: "segment", value: line.slice(lastIndex) });
	}

	return tokens;
}

export function parseChordGrid(block: string, options?: ParseChordGridOptions): ParsedChordGrid {
	const chordStyle: ChordSymbolStyle = options?.chordStyle ?? "international";
	let meter = options?.defaultMeter ?? "4/4";
	let beatsPerBar = beatsFromMeter(meter);
	let bpm = options?.defaultBpm;
	let key = options?.defaultKey;

	const unrecognizedTokens: string[] = [];
	const allBars: ChordGridBar[] = [];
	const sections: { label: string; bars: ChordGridBar[] }[] = [];

	const sectionState: { active: { label: string; bars: ChordGridBar[] } | null } = { active: null };
	let pendingRepeatStart = false;

	const ensureSection = (label: string): { label: string; bars: ChordGridBar[] } => {
		if (sectionState.active?.label === label) {
			return sectionState.active;
		}

		const next = { label, bars: [] as ChordGridBar[] };
		sections.push(next);
		sectionState.active = next;

		return next;
	};

	for (const rawLine of block.split(/\r?\n/)) {
		const trimmed = rawLine.trim();

		if (trimmed === "" || trimmed.startsWith("//")) {
			continue;
		}

		if (!trimmed.includes("|")) {
			const standaloneMeter = STANDALONE_METER_RE.exec(trimmed);

			if (standaloneMeter !== null) {
				meter = trimmed;
				beatsPerBar = beatsFromMeter(meter);
				continue;
			}

			const metaMatch = METADATA_LINE_RE.exec(trimmed);

			if (metaMatch?.[1] !== undefined && metaMatch[2] !== undefined) {
				const metaKey = metaMatch[1].toLowerCase();
				const metaValue = metaMatch[2].trim();

				if (metaKey === "meter" || metaKey === "time" || metaKey === "compasso") {
					meter = metaValue;
					beatsPerBar = beatsFromMeter(meter);
				} else if (metaKey === "beats") {
					const parsedBeats = Number.parseInt(metaValue, 10);

					if (Number.isFinite(parsedBeats) && parsedBeats >= 1 && parsedBeats <= 16) {
						beatsPerBar = parsedBeats;
					}
				} else if (metaKey === "bpm" || metaKey === "tempo") {
					const parsedBpm = Number(metaValue);

					if (Number.isFinite(parsedBpm) && parsedBpm >= 1 && parsedBpm <= 400) {
						bpm = parsedBpm;
					}
				} else if (metaKey === "key" || metaKey === "tom") {
					if (metaValue.length > 0) {
						key = metaValue;
					}
				}

				continue;
			}

			const bracketMatch = BRACKET_SECTION_RE.exec(trimmed);

			if (bracketMatch?.[1] !== undefined) {
				ensureSection(bracketMatch[1].trim());
				continue;
			}

			const headingMatch = HEADING_SECTION_RE.exec(trimmed);

			if (headingMatch?.[1] !== undefined) {
				ensureSection(headingMatch[1].trim());
				continue;
			}

			const colonMatch = COLON_SECTION_RE.exec(trimmed);

			if (colonMatch?.[1] !== undefined) {
				ensureSection(colonMatch[1].trim());
				continue;
			}

			continue;
		}

		const section = sectionState.active ?? ensureSection("Main");
		const tokens = tokenizeBarLine(trimmed);

		for (const token of tokens) {
			if (token.kind === "delimiter") {
				if (token.value === ":|" || token.value === ":|:") {
					const lastBar = allBars.at(-1);

					if (lastBar !== undefined) {
						const updatedLast: ChordGridBar = { ...lastBar, repeatEnd: true };
						allBars[allBars.length - 1] = updatedLast;

						if (section.bars.length > 0 && section.bars.at(-1)?.barNumber === lastBar.barNumber) {
							section.bars[section.bars.length - 1] = updatedLast;
						}
					}
				}

				if (token.value === "|:" || token.value === ":|:") {
					pendingRepeatStart = true;
				}

				continue;
			}

			const seg = token.value.trim();

			if (seg === "") {
				continue;
			}

			const previousBar = allBars.at(-1);

			const { chords, isRepeatPreviousBar } = parseBarTokens(
				seg,
				beatsPerBar,
				previousBar,
				chordStyle,
				unrecognizedTokens,
			);

			const bar: ChordGridBar = {
				barNumber: allBars.length + 1,
				sectionLabel: section.label,
				chords,
				beatsPerBar,
				repeatStart: pendingRepeatStart,
				repeatEnd: false,
				isRepeatPreviousBar,
				rawText: seg,
			};

			pendingRepeatStart = false;
			allBars.push(bar);
			section.bars.push(bar);
		}
	}

	const finalSections: ChordGridSection[] = [];

	for (const sec of sections) {
		const first = sec.bars[0];
		const last = sec.bars.at(-1);

		if (first === undefined || last === undefined) {
			continue;
		}

		finalSections.push({
			label: sec.label,
			startBar: first.barNumber,
			endBar: last.barNumber,
			bars: sec.bars,
		});
	}

	return {
		meter,
		beatsPerBar,
		...(bpm !== undefined ? { bpm } : {}),
		...(key !== undefined ? { key } : {}),
		sections: finalSections,
		bars: allBars,
		totalBars: allBars.length,
		unrecognizedTokens,
	};
}

function noteToPitchClass(note: ParsedNote): number {
	const base = PITCH_LETTER_PC[note.letter];

	return (((base + note.accidental) % 12) + 12) % 12;
}

function parseKeyCenter(keyCenter: string): { readonly rootPc: number; readonly isMinor: boolean } | null {
	const trimmed = keyCenter.trim();

	if (trimmed === "") {
		return null;
	}

	const minorSuffix = /\s*(?:minor|min|m)$/i.exec(trimmed);
	const isMinor = minorSuffix !== null;
	const stripped = isMinor ? trimmed.slice(0, minorSuffix.index).trim() : trimmed.replace(/\s*(?:major|maj)$/i, "");
	const parsed = parseNote(stripped);

	if (parsed === null) {
		return null;
	}

	return {
		rootPc: noteToPitchClass(parsed),
		isMinor,
	};
}

function chordToRomanNumeral(
	chord: ParsedChord,
	keyCenter: { readonly rootPc: number; readonly isMinor: boolean },
): string {
	const interval = (((noteToPitchClass(chord.root) - keyCenter.rootPc) % 12) + 12) % 12;
	const degrees = keyCenter.isMinor ? MINOR_DEGREES : MAJOR_DEGREES;
	const baseDegree = degrees[interval] ?? "I";
	const numeral = LOWERCASE_QUALITIES.has(chord.quality) ? baseDegree.toLowerCase() : baseDegree;
	const suffix = ROMAN_SUFFIX_BY_QUALITY[chord.quality];

	return `${numeral}${suffix}`;
}

function formatSectionGridText(section: ChordGridSection, meter: string): string {
	const parts: string[] = [];

	for (const bar of section.bars) {
		const open = bar.repeatStart ? "|:" : "|";
		const close = bar.repeatEnd ? ":|" : "|";

		const body = bar.isRepeatPreviousBar
			? "%"
			: bar.chords
					.map((beat) => {
						if (beat.isContinuation) {
							return "/";
						}

						if (beat.isRest) {
							return "N.C.";
						}

						return beat.normalized ?? beat.raw;
					})
					.join(" ");

		parts.push(`${open} ${body} ${close}`);
	}

	return `${meter} ${parts.join(" ")}`;
}

function makeUniqueSectionId(label: string, seen: Map<string, number>): string {
	let base: string;

	try {
		base = sanitizeSlug(label);
	} catch {
		base = "section";
	}

	const count = seen.get(base) ?? 0;
	seen.set(base, count + 1);

	return count === 0 ? base : `${base}-${String(count + 1)}`;
}

export function buildSongStructureFromChordGrids(
	grids: readonly ParsedChordGrid[],
	keyCenter: string,
): SongChordGridStructure | undefined {
	const nonEmptyGrids = grids.filter((grid) => grid.totalBars > 0);

	if (nonEmptyGrids.length === 0) {
		return undefined;
	}

	const parsedKey = parseKeyCenter(keyCenter);
	const songSections: SongSection[] = [];
	const analysisSections: FormAnalysisSection[] = [];
	const seenSectionIds = new Map<string, number>();
	let barOffset = 0;

	for (const grid of nonEmptyGrids) {
		for (const section of grid.sections) {
			const startBar = section.startBar + barOffset;
			const endBar = section.endBar + barOffset;
			const id = makeUniqueSectionId(section.label, seenSectionIds);

			songSections.push({
				id,
				label: section.label,
				startSec: 0,
				endSec: 0,
				startBar,
				endBar,
			});

			const romanNumerals: string[] = [];

			if (parsedKey !== null) {
				for (const bar of section.bars) {
					for (const beat of bar.chords) {
						if (beat.chord !== null && !beat.isContinuation) {
							romanNumerals.push(chordToRomanNumeral(beat.chord, parsedKey));
						}
					}
				}
			}

			analysisSections.push({
				label: section.label,
				startBar,
				endBar,
				romanNumerals,
				notes: formatSectionGridText(section, grid.meter),
			});
		}

		barOffset += grid.totalBars;
	}

	const form = analysisSections.map((section) => section.label).join(" - ");

	return {
		sections: songSections,
		analysis: {
			form: form.length > 0 ? form : "Main",
			keyCenter: keyCenter.trim().length > 0 ? keyCenter.trim() : "C",
			sections: analysisSections,
			modulations: [],
			voiceLeading: [],
		},
	};
}

export function buildRhythmLaneFromChordGrid(grid: ParsedChordGrid): RhythmLane {
	const steps: RhythmStep[] = [];

	for (const bar of grid.bars) {
		if (bar.chords.length === 0) {
			steps.push(0);
			continue;
		}

		for (let i = 0; i < bar.chords.length; i += 1) {
			const beat = bar.chords[i];

			if (beat === undefined || beat.isRest || beat.isContinuation) {
				steps.push(0);
			} else if (i === 0) {
				steps.push(2);
			} else {
				steps.push(1);
			}
		}
	}

	return {
		id: "chords",
		label: "Chord Grid",
		role: "harmony",
		steps: steps.length > 0 ? steps : [2, 0, 1, 0],
	};
}

import type { Motif } from "../domain/index.ts";
import {
	formatChord,
	type MusicI18nPreferences,
	type ParsedChord,
	type ParsedNote,
	parseChord,
	parseNote,
} from "../i18n/index.ts";
import { noteToSemitone } from "./ear-training.ts";
import { formatKeyLabel, generate12KeyCycle, type KeyCycleMode } from "./technique.ts";

export interface VocabularyMotif extends Motif {
	readonly chordProgression: readonly string[];
	readonly defaultBpm: number;
	readonly instrumentLabel: string;
	readonly alphaTex: string;
}

export interface TransposedMotifView {
	readonly motif: VocabularyMotif;
	readonly targetKey: string;
	readonly targetKeyLabel: string;
	readonly semitoneShift: number;
	readonly chords: readonly string[];
	readonly progressionText: string;
	readonly alphaTex: string;
	readonly isPracticed: boolean;
}

export interface BackingLoopState {
	readonly activeMotifId: string | null;
	readonly playing: boolean;
	readonly bpm: number;
	readonly cycleMode: KeyCycleMode;
	readonly currentKeyIndex: number;
	readonly currentKey: string;
	readonly barsPerKey: number;
	readonly completedLoops: number;
}

const FLAT_KEYS = new Set(["F", "Bb", "Eb", "Ab", "Db", "Gb", "Cb"]);

const SHARP_PITCH_TABLE: readonly ParsedNote[] = [
	{ letter: "C", accidental: 0 },
	{ letter: "C", accidental: 1 },
	{ letter: "D", accidental: 0 },
	{ letter: "D", accidental: 1 },
	{ letter: "E", accidental: 0 },
	{ letter: "F", accidental: 0 },
	{ letter: "F", accidental: 1 },
	{ letter: "G", accidental: 0 },
	{ letter: "G", accidental: 1 },
	{ letter: "A", accidental: 0 },
	{ letter: "A", accidental: 1 },
	{ letter: "B", accidental: 0 },
];

const FLAT_PITCH_TABLE: readonly ParsedNote[] = [
	{ letter: "C", accidental: 0 },
	{ letter: "D", accidental: -1 },
	{ letter: "D", accidental: 0 },
	{ letter: "E", accidental: -1 },
	{ letter: "E", accidental: 0 },
	{ letter: "F", accidental: 0 },
	{ letter: "G", accidental: -1 },
	{ letter: "G", accidental: 0 },
	{ letter: "A", accidental: -1 },
	{ letter: "A", accidental: 0 },
	{ letter: "B", accidental: -1 },
	{ letter: "B", accidental: 0 },
];

export function computeSemitoneDelta(fromKey: string, toKey: string): number {
	const fromParsed = parseNote(fromKey);
	const toParsed = parseNote(toKey);
	if (fromParsed === null || toParsed === null) {
		return 0;
	}

	return (((noteToSemitone(toParsed) - noteToSemitone(fromParsed)) % 12) + 12) % 12;
}

export function transposeNote(note: ParsedNote, semitones: number, preferFlats = false): ParsedNote {
	const targetSemitone = (((noteToSemitone(note) + semitones) % 12) + 12) % 12;
	const table = preferFlats ? FLAT_PITCH_TABLE : SHARP_PITCH_TABLE;
	const base = table[targetSemitone] ?? { letter: "C", accidental: 0 };

	return note.octave === undefined ? base : { ...base, octave: note.octave };
}

export function transposeParsedChord(chord: ParsedChord, semitones: number, preferFlats = false): ParsedChord {
	const root = transposeNote(chord.root, semitones, preferFlats);
	const bass = chord.bass === undefined ? undefined : transposeNote(chord.bass, semitones, preferFlats);

	return bass === undefined ? { ...chord, root } : { ...chord, root, bass };
}

export function transposeChordSymbol(
	symbol: string,
	fromKey: string,
	toKey: string,
	i18n?: MusicI18nPreferences,
): string {
	const parsed = parseChord(symbol);
	if (parsed === null) {
		return symbol;
	}

	const semitones = computeSemitoneDelta(fromKey, toKey);
	const preferFlats = FLAT_KEYS.has(toKey.trim().replaceAll("♭", "b"));
	const transposed = semitones === 0 ? parsed : transposeParsedChord(parsed, semitones, preferFlats);

	return formatChord(transposed, {
		style: i18n?.chordStyle ?? "brazilian",
		noteNaming: i18n?.noteNaming ?? "letter",
		accidentals: i18n?.accidentalStyle ?? "ascii",
	});
}

function buildTransposedAlphaTex(motif: VocabularyMotif, chords: readonly string[], targetKeyLabel: string): string {
	let idx = 0;

	const withChords = motif.alphaTex.replace(/\{\s*ch\s+"[^"]+"\s*\}/gu, () => {
		const chord = chords[idx] ?? chords[chords.length - 1] ?? "";
		idx += 1;

		return `{ ch "${chord}" }`;
	});

	if (withChords.includes("\\subtitle")) {
		return withChords.replace(/\\subtitle\s+"[^"]+"/u, `\\subtitle "Key of ${targetKeyLabel}"`);
	}

	return `\\subtitle "Key of ${targetKeyLabel}"\n${withChords}`;
}

export function transposeMotif(
	motif: VocabularyMotif,
	targetKey: string,
	i18n?: MusicI18nPreferences,
): TransposedMotifView {
	const semitoneShift = computeSemitoneDelta(motif.originalKey, targetKey);
	const chords = motif.chordProgression.map((sym) => transposeChordSymbol(sym, motif.originalKey, targetKey, i18n));
	const targetKeyLabel = formatKeyLabel(targetKey, i18n);
	const progressionText = chords.join(" → ");
	const alphaTex = buildTransposedAlphaTex(motif, chords, targetKeyLabel);
	const isPracticed = motif.practicedKeys.some((k) => computeSemitoneDelta(k, targetKey) === 0);

	return {
		motif,
		targetKey,
		targetKeyLabel,
		semitoneShift,
		chords,
		progressionText,
		alphaTex,
		isPracticed,
	};
}

export function markMotifKeyPracticed(motif: VocabularyMotif, key: string, nowIso?: string): VocabularyMotif {
	const already = motif.practicedKeys.some((k) => computeSemitoneDelta(k, key) === 0);
	if (already) {
		return motif;
	}

	return {
		...motif,
		practicedKeys: [...motif.practicedKeys, key],
		updatedAt: nowIso ?? new Date().toISOString(),
	};
}

export function createBackingLoopState(options?: {
	readonly cycleMode?: KeyCycleMode;
	readonly startKey?: string;
	readonly bpm?: number;
	readonly barsPerKey?: number;
}): BackingLoopState {
	const cycleMode: KeyCycleMode = options?.cycleMode ?? "circle-of-fifths";
	const cycle = generate12KeyCycle(cycleMode);
	const startKey = options?.startKey ?? "D";

	const idx = Math.max(
		0,
		cycle.findIndex((entry) => computeSemitoneDelta(entry.key, startKey) === 0),
	);

	return {
		activeMotifId: null,
		playing: false,
		bpm: Math.max(40, Math.min(240, Math.round(options?.bpm ?? 104))),
		cycleMode,
		currentKeyIndex: idx,
		currentKey: cycle[idx]?.key ?? startKey,
		barsPerKey: Math.max(1, Math.round(options?.barsPerKey ?? 4)),
		completedLoops: 0,
	};
}

export function toggleBackingLoop(
	state: BackingLoopState,
	motif: VocabularyMotif,
	targetKey?: string,
): BackingLoopState {
	if (state.playing && state.activeMotifId === motif.id) {
		return {
			...state,
			playing: false,
		};
	}

	const cycle = generate12KeyCycle(state.cycleMode);
	const key = targetKey ?? state.currentKey;

	const idx = Math.max(
		0,
		cycle.findIndex((entry) => computeSemitoneDelta(entry.key, key) === 0),
	);

	return {
		...state,
		activeMotifId: motif.id,
		playing: true,
		bpm: motif.defaultBpm,
		currentKeyIndex: idx,
		currentKey: cycle[idx]?.key ?? key,
	};
}

export function advanceBackingLoopKey(state: BackingLoopState): BackingLoopState {
	const cycle = generate12KeyCycle(state.cycleMode);
	const nextIdx = (state.currentKeyIndex + 1) % cycle.length;
	const nextKey = cycle[nextIdx]?.key ?? state.currentKey;

	return {
		...state,
		currentKeyIndex: nextIdx,
		currentKey: nextKey,
		completedLoops: state.completedLoops + 1,
	};
}

export function setBackingLoopKey(state: BackingLoopState, key: string): BackingLoopState {
	const cycle = generate12KeyCycle(state.cycleMode);

	const idx = Math.max(
		0,
		cycle.findIndex((entry) => computeSemitoneDelta(entry.key, key) === 0),
	);

	return {
		...state,
		currentKeyIndex: idx,
		currentKey: cycle[idx]?.key ?? key,
	};
}

export function createDefaultVocabularyMotifs(): readonly VocabularyMotif[] {
	const now = "2026-06-01T10:00:00.000Z";

	return [
		{
			id: "bossa-ii-v-i-enclosure",
			title: "ii–V–I descending enclosure",
			instrumentIds: ["nylon-guitar", "piano-61"],
			genreIds: ["bossa-nova", "jazz"],
			originalKey: "D",
			harmonicContext: "ii7 → V7(b9) → Imaj7",
			practicedKeys: ["C", "G", "D", "F"],
			chordProgression: ["Em7", "A7(b9)", "Dmaj7"],
			defaultBpm: 104,
			instrumentLabel: "Guitar / Piano",
			alphaTex: `\\title "ii-V-I descending enclosure" \\tempo 104
:8 7.2{ ch "Em7" } 5.2 4.3 5.3 7.3 5.3 4.4 5.4 |
:8 6.3{ ch "A7(b9)" } 5.3 4.4 5.4 7.4 5.4 4.5 5.5 |
:2 (5.5 7.4 6.3 7.2){ ch "D7M" } :2 r`,
			notes: "Target the 3rd of Imaj7 via chromatic half-step enclosure from above and below.",
			createdAt: now,
			updatedAt: now,
		},
		{
			id: "choro-baixaria-turnaround",
			title: "Choro baixaria turnaround",
			instrumentIds: ["nylon-guitar"],
			genreIds: ["choro"],
			originalKey: "D",
			harmonicContext: "vi → V7/vi (1st inv) → vi/5 → V7/V (1st inv)",
			practicedKeys: ["D", "G"],
			chordProgression: ["Bm", "F#7/A#", "Bm/A", "E7/G#"],
			defaultBpm: 92,
			instrumentLabel: "7-string / Classical Guitar",
			alphaTex: `\\title "Choro baixaria turnaround" \\tempo 92
:8 2.5{ ch "Bm" } 4.5 5.5 4.4 1.5{ ch "F#7/A#" } 4.5 2.4 4.4 |
:8 0.5{ ch "Bm/A" } 2.5 4.5 2.4 4.6{ ch "E7/G#" } 2.5 4.5 2.4`,
			notes: "Keep descending bass line legato on the thumb (p) while upper voices stay light.",
			createdAt: now,
			updatedAt: now,
		},
		{
			id: "neosoul-rootless-9th-lh",
			title: "Neo-soul rootless 9th voicing (Piano LH)",
			instrumentIds: ["piano-61"],
			genreIds: ["neo-soul", "jazz"],
			originalKey: "E",
			harmonicContext: "ii9 → V13(b9) → i9",
			practicedKeys: ["C", "E", "A"],
			chordProgression: ["F#m9", "B13(b9)", "Em9"],
			defaultBpm: 84,
			instrumentLabel: "Piano LH",
			alphaTex: `\\title "Neo-soul rootless 9th voicing" \\tempo 84
:2 (4.4 7.3 6.2 7.1){ ch "F#m9" } :2 (4.4 7.3 6.2 6.1){ ch "B13(b9)" } |
:1 (2.4 5.3 4.2 5.1){ ch "Em9" }`,
			notes: "Smooth 7th-to-3rd guide-tone drop in the inner voices; keep LH below middle C.",
			createdAt: now,
			updatedAt: now,
		},
	];
}

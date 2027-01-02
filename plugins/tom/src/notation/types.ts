import type { FormHarmonicAnalysis, ScoreFormat, ScoreSyncPoint } from "../domain/index.ts";
import type { MusicI18nPreferences } from "../i18n/index.ts";

export const NOTATION_MODES = ["standard", "grand-staff", "classical-guitar", "tab", "melody"] as const;

export type NotationMode = (typeof NOTATION_MODES)[number];

export type ScoreTheme = "light" | "dark";

export interface NotationLayers {
	readonly standardStaff: boolean;
	readonly tab: boolean;
	readonly chordSymbols: boolean;
	readonly romanNumerals: boolean;
	readonly fingerings: boolean;
	readonly lyrics: boolean;
}

export interface FocusBarRange {
	readonly startBar: number;
	readonly endBar: number;
}

export interface NoteFingeringAnnotation {
	readonly leftHand?: string;
	readonly rightHand?: string;
}

export interface BarAnnotation {
	readonly barNumber: number;
	readonly chords: readonly string[];
	readonly rawChords: readonly string[];
	readonly romanNumerals: readonly string[];
	readonly fingerings: readonly NoteFingeringAnnotation[];
	readonly lyrics: readonly string[];
}

export interface BeatBounds {
	readonly barNumber: number;
	readonly beatIndex: number;
	readonly beatNumber: number;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface BarBounds {
	readonly barNumber: number;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly beats: readonly BeatBounds[];
}

export interface ParsedScoreSummary {
	readonly title: string;
	readonly artist: string;
	readonly tempo: number;
	readonly beatsPerBar: number;
	readonly barCount: number;
	readonly trackCount: number;
	readonly staffCount: number;
	readonly format: ScoreFormat;
	readonly bars: readonly BarAnnotation[];
}

export interface RenderedScoreChunk {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly svg: string;
}

export interface RenderedScore {
	readonly summary: ParsedScoreSummary;
	readonly totalWidth: number;
	readonly totalHeight: number;
	readonly chunks: readonly RenderedScoreChunk[];
	readonly barBounds: readonly BarBounds[];
	readonly visibleStartBar: number;
	readonly visibleEndBar: number;
	readonly layers: NotationLayers;
	readonly mode: NotationMode;
	readonly tabAvailable: boolean;
}

export interface BarBeatTarget {
	readonly bar: number;
	readonly beat: number;
	readonly timeSec: number;
}

export interface BarLoopSelection {
	readonly startBar: number;
	readonly endBar: number;
	readonly startSec: number;
	readonly endSec: number;
}

export interface RenderScoreOptions {
	readonly mode?: NotationMode;
	readonly layers?: Partial<NotationLayers>;
	readonly i18n?: MusicI18nPreferences;
	readonly analysis?: FormHarmonicAnalysis;
	readonly romanNumeralsByBar?: Readonly<Record<number, readonly string[]>>;
	readonly focusRange?: FocusBarRange | null;
	readonly sliceToFocus?: boolean;
	readonly width?: number;
	readonly scale?: number;
	readonly theme?: ScoreTheme;
	readonly trackIndex?: number;
	readonly syncPoints?: readonly ScoreSyncPoint[];
	/** Open strings' MIDI pitches from the lowest string: a pitch-only score gets strings and frets for them. */
	readonly tuning?: readonly number[];
}

export function defaultLayersForMode(mode: NotationMode): NotationLayers {
	switch (mode) {
		case "standard":
			return {
				standardStaff: true,
				tab: false,
				chordSymbols: true,
				romanNumerals: false,
				fingerings: false,
				lyrics: false,
			};
		case "grand-staff":
			return {
				standardStaff: true,
				tab: false,
				chordSymbols: true,
				romanNumerals: true,
				fingerings: true,
				lyrics: false,
			};
		case "classical-guitar":
			return {
				standardStaff: true,
				tab: true,
				chordSymbols: true,
				romanNumerals: true,
				fingerings: true,
				lyrics: false,
			};
		case "tab":
			return {
				standardStaff: false,
				tab: true,
				chordSymbols: true,
				romanNumerals: false,
				fingerings: false,
				lyrics: false,
			};
		case "melody":
			return {
				standardStaff: true,
				tab: false,
				chordSymbols: true,
				romanNumerals: false,
				fingerings: false,
				lyrics: true,
			};
	}
}

export function mergeNotationLayers(mode: NotationMode, overrides?: Partial<NotationLayers>): NotationLayers {
	const base = defaultLayersForMode(mode);

	if (overrides === undefined) {
		return base;
	}

	return {
		standardStaff: overrides.standardStaff ?? base.standardStaff,
		tab: overrides.tab ?? base.tab,
		chordSymbols: overrides.chordSymbols ?? base.chordSymbols,
		romanNumerals: overrides.romanNumerals ?? base.romanNumerals,
		fingerings: overrides.fingerings ?? base.fingerings,
		lyrics: overrides.lyrics ?? base.lyrics,
	};
}

export interface ScoreNote {
	readonly midi: number;
	/** 1 is the highest string, as tab numbers them. */
	readonly string?: number;
	readonly fret?: number;
}

export interface ScoreNoteEvent {
	readonly timeSec: number;
	readonly durationSec: number;
	readonly notes: readonly ScoreNote[];
}

export interface ScoreNoteEvents {
	readonly tempo: number;
	readonly beatsPerBar: number;
	readonly barCount: number;
	readonly stringCount: number;
	readonly events: readonly ScoreNoteEvent[];
}

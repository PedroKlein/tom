export type UiLocale = "en" | "pt-BR";

export type NoteNamingSystem = "letter" | "solfege" | "german";

export type ChordSymbolStyle = "international" | "brazilian";

export type BilingualStudyMode = "off" | "pt-BR-en" | "en-pt-BR";

export type AccidentalStyle = "unicode" | "ascii";

export interface MusicI18nPreferences {
	readonly noteNaming: NoteNamingSystem;
	readonly chordStyle: ChordSymbolStyle;
	readonly bilingualMode: BilingualStudyMode;
	readonly accidentalStyle?: AccidentalStyle;
}

export type PitchLetter = "C" | "D" | "E" | "F" | "G" | "A" | "B";

export type Accidental = -2 | -1 | 0 | 1 | 2;

export interface ParsedNote {
	readonly letter: PitchLetter;
	readonly accidental: Accidental;
	readonly octave?: number;
}

export type ChordQuality =
	| "maj"
	| "min"
	| "dim"
	| "dim7"
	| "m7b5"
	| "aug"
	| "aug7"
	| "maj7"
	| "maj9"
	| "mMaj7"
	| "7"
	| "9"
	| "11"
	| "13"
	| "m7"
	| "m9"
	| "m11"
	| "m13"
	| "6"
	| "m6"
	| "6/9"
	| "sus4"
	| "sus2"
	| "7sus4"
	| "add9"
	| "madd9"
	| "5";

export interface ParsedChord {
	readonly root: ParsedNote;
	readonly quality: ChordQuality;
	readonly extensions: readonly string[];
	readonly bass?: ParsedNote;
}

export type MusicTermCategory = "theory" | "rhythm" | "practice" | "mixing";

export interface MusicTerm {
	readonly id: string;
	readonly category: MusicTermCategory;
	readonly en: string;
	readonly "pt-BR": string;
}

export { type FormatChordOptions, formatChord, parseChord } from "./chords.ts";
export { type FormatNoteOptions, formatNote, parseNote } from "./notes.ts";
export {
	type FormatTermOptions,
	formatBilingualTerm,
	formatMusicTerm,
	getMusicTerm,
	listMusicTerms,
	MUSIC_TERMS,
	type MusicTermId,
} from "./terms.ts";
export type {
	Accidental,
	AccidentalStyle,
	BilingualStudyMode,
	ChordQuality,
	ChordSymbolStyle,
	MusicI18nPreferences,
	MusicTerm,
	MusicTermCategory,
	NoteNamingSystem,
	ParsedChord,
	ParsedNote,
	PitchLetter,
	UiLocale,
} from "./types.ts";

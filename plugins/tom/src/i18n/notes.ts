import type { Accidental, AccidentalStyle, NoteNamingSystem, ParsedNote, PitchLetter } from "./types.ts";

export interface FormatNoteOptions {
	readonly system?: NoteNamingSystem;
	readonly accidentals?: AccidentalStyle;
}

export interface NotePrefixMatch {
	readonly note: ParsedNote;
	readonly rest: string;
}

const SOLFEGE_BY_LETTER: Readonly<Record<PitchLetter, string>> = {
	C: "Dó",
	D: "Ré",
	E: "Mi",
	F: "Fá",
	G: "Sol",
	A: "Lá",
	B: "Si",
};

const SOLFEGE_TOKENS: readonly (readonly [string, PitchLetter])[] = [
	["sol", "G"],
	["dó", "C"],
	["do", "C"],
	["ré", "D"],
	["re", "D"],
	["mi", "E"],
	["fá", "F"],
	["fa", "F"],
	["lá", "A"],
	["la", "A"],
	["si", "B"],
];

const GERMAN_SUFFIX_TOKENS: readonly (readonly [string, PitchLetter, Accidental])[] = [
	["cis", "C", 1],
	["dis", "D", 1],
	["eis", "E", 1],
	["fis", "F", 1],
	["gis", "G", 1],
	["ais", "A", 1],
	["his", "B", 1],
	["ces", "C", -1],
	["des", "D", -1],
	["fes", "F", -1],
	["ges", "G", -1],
	["bes", "B", -2],
	["es", "E", -1],
	["as", "A", -1],
];

const LETTER_SET: Readonly<Record<string, PitchLetter>> = {
	C: "C",
	D: "D",
	E: "E",
	F: "F",
	G: "G",
	A: "A",
	B: "B",
};

function parseAccidentalPrefix(input: string): { accidental: Accidental; rest: string } {
	if (input.startsWith("##") || input.startsWith("♯♯")) {
		return { accidental: 2, rest: input.slice(2) };
	}

	if (input.startsWith("𝄪")) {
		return { accidental: 2, rest: input.slice("𝄪".length) };
	}

	if (input.startsWith("bb") || input.startsWith("♭♭")) {
		return { accidental: -2, rest: input.slice(2) };
	}

	if (input.startsWith("𝄫")) {
		return { accidental: -2, rest: input.slice("𝄫".length) };
	}

	if (input.startsWith("#") || input.startsWith("♯")) {
		return { accidental: 1, rest: input.slice(1) };
	}

	if (input.startsWith("b") || input.startsWith("♭")) {
		return { accidental: -1, rest: input.slice(1) };
	}

	return { accidental: 0, rest: input };
}

function formatAccidental(accidental: Accidental, style: AccidentalStyle): string {
	switch (accidental) {
		case -2:
			return style === "unicode" ? "𝄫" : "bb";
		case -1:
			return style === "unicode" ? "♭" : "b";
		case 0:
			return "";
		case 1:
			return style === "unicode" ? "♯" : "#";
		case 2:
			return style === "unicode" ? "𝄪" : "##";
	}
}

function clampAccidental(value: number): Accidental | null {
	if (value === -2 || value === -1 || value === 0 || value === 1 || value === 2) {
		return value;
	}

	return null;
}

function parseLetterPrefix(input: string, allowGermanH: boolean): NotePrefixMatch | null {
	const first = input[0];
	if (first === undefined) {
		return null;
	}

	const upper = first.toUpperCase();
	const letter = upper === "H" && allowGermanH ? "B" : LETTER_SET[upper];
	if (letter === undefined) {
		return null;
	}

	const { accidental, rest } = parseAccidentalPrefix(input.slice(1));

	return { note: { letter, accidental }, rest };
}

function parseSolfegePrefix(input: string): NotePrefixMatch | null {
	const lower = input.toLowerCase();

	for (const [token, letter] of SOLFEGE_TOKENS) {
		if (lower.startsWith(token)) {
			const { accidental, rest } = parseAccidentalPrefix(input.slice(token.length));

			return { note: { letter, accidental }, rest };
		}
	}

	return null;
}

function parseGermanPrefix(input: string): NotePrefixMatch | null {
	const lower = input.toLowerCase();

	for (const [token, letter, accidental] of GERMAN_SUFFIX_TOKENS) {
		if (lower.startsWith(token)) {
			const rest = input.slice(token.length);
			if ((token === "as" || token === "es") && rest.toLowerCase().startsWith("us")) {
				continue;
			}

			return { note: { letter, accidental }, rest };
		}
	}

	const first = input[0];
	if (first === undefined) {
		return null;
	}

	const upper = first.toUpperCase();
	if (upper === "H") {
		const { accidental, rest } = parseAccidentalPrefix(input.slice(1));

		return { note: { letter: "B", accidental }, rest };
	}

	if (upper === "B") {
		const { accidental: mod, rest } = parseAccidentalPrefix(input.slice(1));
		const combined = clampAccidental(-1 + mod);
		if (combined === null) {
			return null;
		}

		return { note: { letter: "B", accidental: combined }, rest };
	}

	const letter = LETTER_SET[upper];
	if (letter === undefined) {
		return null;
	}

	const { accidental, rest } = parseAccidentalPrefix(input.slice(1));

	return { note: { letter, accidental }, rest };
}

export function parseNotePrefix(input: string, system: NoteNamingSystem): NotePrefixMatch | null {
	switch (system) {
		case "letter":
			return parseLetterPrefix(input, false);
		case "solfege":
			return parseSolfegePrefix(input);
		case "german":
			return parseGermanPrefix(input);
	}
}

function attachOctave(match: NotePrefixMatch): ParsedNote | null {
	if (match.rest === "") {
		return match.note;
	}

	const octaveMatch = /^(-?\d+)$/.exec(match.rest);
	if (octaveMatch === null) {
		return null;
	}

	const octaveStr = octaveMatch[1];
	if (octaveStr === undefined) {
		return null;
	}

	const octave = Number.parseInt(octaveStr, 10);

	return { ...match.note, octave };
}

export function parseNote(input: string, system?: NoteNamingSystem): ParsedNote | null {
	const trimmed = input.trim();
	if (trimmed === "") {
		return null;
	}

	if (system !== undefined) {
		const match = parseNotePrefix(trimmed, system);

		return match === null ? null : attachOctave(match);
	}

	const solfegeMatch = parseSolfegePrefix(trimmed);
	if (solfegeMatch !== null) {
		const parsed = attachOctave(solfegeMatch);
		if (parsed !== null) {
			return parsed;
		}
	}

	const letterMatch = parseLetterPrefix(trimmed, true);
	if (letterMatch !== null) {
		const parsed = attachOctave(letterMatch);
		if (parsed !== null) {
			return parsed;
		}
	}

	return null;
}

export function formatNote(note: ParsedNote, options?: FormatNoteOptions): string {
	const system: NoteNamingSystem = options?.system ?? "letter";
	const accidentalStyle: AccidentalStyle = options?.accidentals ?? "unicode";
	const octaveSuffix = note.octave === undefined ? "" : String(note.octave);

	if (system === "solfege") {
		const base = SOLFEGE_BY_LETTER[note.letter];

		return `${base}${formatAccidental(note.accidental, accidentalStyle)}${octaveSuffix}`;
	}

	if (system === "german") {
		if (note.letter === "B") {
			if (note.accidental === -1) {
				return `B${octaveSuffix}`;
			}

			if (note.accidental === -2) {
				return `B${formatAccidental(-1, accidentalStyle)}${octaveSuffix}`;
			}

			return `H${formatAccidental(note.accidental, accidentalStyle)}${octaveSuffix}`;
		}

		return `${note.letter}${formatAccidental(note.accidental, accidentalStyle)}${octaveSuffix}`;
	}

	return `${note.letter}${formatAccidental(note.accidental, accidentalStyle)}${octaveSuffix}`;
}

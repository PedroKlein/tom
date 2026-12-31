import { formatNote, parseNotePrefix } from "./notes.ts";
import type {
	AccidentalStyle,
	ChordQuality,
	ChordSymbolStyle,
	NoteNamingSystem,
	ParsedChord,
	ParsedNote,
} from "./types.ts";

export interface FormatChordOptions {
	readonly style?: ChordSymbolStyle;
	readonly noteNaming?: NoteNamingSystem;
	readonly accidentals?: AccidentalStyle;
}

const QUALITY_PATTERNS: readonly (readonly [string, ChordQuality])[] = [
	["m7(b5)", "m7b5"],
	["m7(♭5)", "m7b5"],
	["m7b5", "m7b5"],
	["m7♭5", "m7b5"],
	["-7(b5)", "m7b5"],
	["-7(♭5)", "m7b5"],
	["-7b5", "m7b5"],
	["-7♭5", "m7b5"],
	["ø7", "m7b5"],
	["Ø7", "m7b5"],
	["ø", "m7b5"],
	["Ø", "m7b5"],
	["m(maj7)", "mMaj7"],
	["m(7M)", "mMaj7"],
	["mMaj7", "mMaj7"],
	["mmaj7", "mMaj7"],
	["m7M", "mMaj7"],
	["mΔ7", "mMaj7"],
	["mΔ", "mMaj7"],
	["-Δ7", "mMaj7"],
	["-Δ", "mMaj7"],
	["m(add9)", "madd9"],
	["madd9", "madd9"],
	["7sus4", "7sus4"],
	["7sus", "7sus4"],
	["7(4)", "7sus4"],
	["7M(9)", "maj9"],
	["maj9", "maj9"],
	["Maj9", "maj9"],
	["M9", "maj9"],
	["Δ9", "maj9"],
	["maj7", "maj7"],
	["Maj7", "maj7"],
	["M7", "maj7"],
	["7M", "maj7"],
	["Δ7", "maj7"],
	["Δ", "maj7"],
	["dim7", "dim7"],
	["°7", "dim7"],
	["°", "dim7"],
	["o7", "dim7"],
	["dim", "dim"],
	["aug7", "aug7"],
	["+7", "aug7"],
	["aug", "aug"],
	["+", "aug"],
	["sus4", "sus4"],
	["sus2", "sus2"],
	["sus", "sus4"],
	["add9", "add9"],
	["6/9", "6/9"],
	["6(9)", "6/9"],
	["69", "6/9"],
	["min13", "m13"],
	["m13", "m13"],
	["-13", "m13"],
	["min11", "m11"],
	["m11", "m11"],
	["-11", "m11"],
	["min9", "m9"],
	["m9", "m9"],
	["-9", "m9"],
	["min7", "m7"],
	["m7", "m7"],
	["-7", "m7"],
	["min6", "m6"],
	["m6", "m6"],
	["-6", "m6"],
	["min", "min"],
	["m", "min"],
	["-", "min"],
	["13", "13"],
	["11", "11"],
	["9", "9"],
	["7", "7"],
	["6", "6"],
	["5", "5"],
];

const INTERNATIONAL_QUALITY: Readonly<Record<ChordQuality, string>> = {
	maj: "",
	min: "m",
	dim: "dim",
	dim7: "dim7",
	m7b5: "m7(b5)",
	aug: "aug",
	aug7: "aug7",
	maj7: "maj7",
	maj9: "maj9",
	mMaj7: "m(maj7)",
	"7": "7",
	"9": "9",
	"11": "11",
	"13": "13",
	m7: "m7",
	m9: "m9",
	m11: "m11",
	m13: "m13",
	"6": "6",
	m6: "m6",
	"6/9": "6/9",
	sus4: "sus4",
	sus2: "sus2",
	"7sus4": "7sus4",
	add9: "add9",
	madd9: "m(add9)",
	"5": "5",
};

const BRAZILIAN_QUALITY: Readonly<Record<ChordQuality, string>> = {
	maj: "",
	min: "m",
	dim: "dim",
	dim7: "°",
	m7b5: "ø",
	aug: "aug",
	aug7: "7(#5)",
	maj7: "7M",
	maj9: "7M(9)",
	mMaj7: "m(7M)",
	"7": "7",
	"9": "9",
	"11": "11",
	"13": "13",
	m7: "m7",
	m9: "m9",
	m11: "m11",
	m13: "m13",
	"6": "6",
	m6: "m6",
	"6/9": "6(9)",
	sus4: "sus4",
	sus2: "sus2",
	"7sus4": "7(4)",
	add9: "add9",
	madd9: "m(add9)",
	"5": "5",
};

const EXTENSION_TOKEN_RE = /^(alt|(?:[b♭#♯])?(?:4|5|6|9|11|13)|add(?:9|11|13)|no[35]|omit[35])/;

const ACCENTED_SOLFEGE_RE = /^(?:dó|ré|fá|lá)/i;

function normalizeExtensionToAscii(token: string): string {
	return token.replaceAll("♭", "b").replaceAll("♯", "#");
}

function formatExtension(token: string, accidentals: AccidentalStyle): string {
	if (accidentals === "unicode") {
		return token.replaceAll("b", "♭").replaceAll("#", "♯");
	}

	return normalizeExtensionToAscii(token);
}

function parseExtensions(raw: string): readonly string[] | null {
	const extensions: string[] = [];
	let rest = raw.trim();

	while (rest !== "") {
		if (rest.startsWith("(")) {
			const closeIdx = rest.indexOf(")");
			if (closeIdx === -1) {
				return null;
			}

			const inside = rest.slice(1, closeIdx).trim();
			if (inside === "") {
				return null;
			}

			const parts = inside.split(",").map((part) => part.trim());

			for (const part of parts) {
				const match = EXTENSION_TOKEN_RE.exec(part);
				if (match?.[0] !== part) {
					return null;
				}

				extensions.push(normalizeExtensionToAscii(part));
			}

			rest = rest.slice(closeIdx + 1).trim();
			continue;
		}

		const match = EXTENSION_TOKEN_RE.exec(rest);
		if (match === null) {
			return null;
		}

		const token = match[1];
		if (token === undefined) {
			return null;
		}

		extensions.push(normalizeExtensionToAscii(token));
		rest = rest.slice(token.length).trim();
	}

	return extensions;
}

function parseQualityAndExtensions(
	raw: string,
): { readonly quality: ChordQuality; readonly extensions: readonly string[] } | null {
	for (const [prefix, quality] of QUALITY_PATTERNS) {
		if (raw.startsWith(prefix)) {
			const remainder = raw.slice(prefix.length);
			const extensions = parseExtensions(remainder);
			if (extensions !== null) {
				return { quality, extensions };
			}
		}
	}

	const extensions = parseExtensions(raw);
	if (extensions !== null) {
		return { quality: "maj", extensions };
	}

	return null;
}

function parseBassNote(rawBass: string, system?: NoteNamingSystem): ParsedNote | null {
	if (system !== undefined) {
		const match = parseNotePrefix(rawBass, system);

		return match?.rest === "" ? match.note : null;
	}

	if (ACCENTED_SOLFEGE_RE.test(rawBass)) {
		const solfMatch = parseNotePrefix(rawBass, "solfege");
		if (solfMatch?.rest === "") {
			return solfMatch.note;
		}
	}

	const letterMatch = parseNotePrefix(rawBass, "letter");
	if (letterMatch?.rest === "") {
		return letterMatch.note;
	}

	if (rawBass[0]?.toUpperCase() === "H") {
		const germanMatch = parseNotePrefix(rawBass, "german");
		if (germanMatch?.rest === "") {
			return germanMatch.note;
		}
	}

	const solfMatch = parseNotePrefix(rawBass, "solfege");
	if (solfMatch?.rest === "") {
		return solfMatch.note;
	}

	return null;
}

function parseBodyWithSystem(body: string, system: NoteNamingSystem): ParsedChord | null {
	const rootMatch = parseNotePrefix(body, system);
	if (rootMatch === null) {
		return null;
	}

	const parsed = parseQualityAndExtensions(rootMatch.rest);
	if (parsed === null) {
		return null;
	}

	return {
		root: rootMatch.note,
		quality: parsed.quality,
		extensions: parsed.extensions,
	};
}

export function parseChord(input: string, system?: NoteNamingSystem): ParsedChord | null {
	const trimmed = input.trim();
	if (trimmed === "") {
		return null;
	}

	let body = trimmed;
	let bass: ParsedNote | undefined;
	const slashIdx = trimmed.lastIndexOf("/");

	if (slashIdx > 0) {
		const candidateBass = trimmed.slice(slashIdx + 1).trim();
		const parsedBass = parseBassNote(candidateBass, system);
		if (parsedBass !== null) {
			body = trimmed.slice(0, slashIdx).trim();
			bass = parsedBass;
		}
	}

	let core: ParsedChord | null;

	if (system !== undefined) {
		core = parseBodyWithSystem(body, system);
	} else if (ACCENTED_SOLFEGE_RE.test(body)) {
		core = parseBodyWithSystem(body, "solfege");
	} else {
		core = parseBodyWithSystem(body, "letter");
		if (core === null && body[0]?.toUpperCase() === "H") {
			core = parseBodyWithSystem(body, "german");
		}

		core ??= parseBodyWithSystem(body, "solfege");
	}

	if (core === null) {
		return null;
	}

	return bass === undefined ? core : { ...core, bass };
}

export function formatChord(chord: ParsedChord, options?: FormatChordOptions): string {
	const style: ChordSymbolStyle = options?.style ?? "international";
	const noteNaming: NoteNamingSystem = options?.noteNaming ?? "letter";
	const accidentals: AccidentalStyle = options?.accidentals ?? "ascii";

	const rootText = formatNote(chord.root, { system: noteNaming, accidentals });

	const rawQuality = style === "brazilian" ? BRAZILIAN_QUALITY[chord.quality] : INTERNATIONAL_QUALITY[chord.quality];

	const qualityText =
		accidentals === "unicode" ? rawQuality.replaceAll("(b", "(♭").replaceAll("(#", "(♯") : rawQuality;

	const extensionText =
		chord.extensions.length > 0
			? `(${chord.extensions.map((ext) => formatExtension(ext, accidentals)).join(",")})`
			: "";

	const bassText = chord.bass === undefined ? "" : `/${formatNote(chord.bass, { system: noteNaming, accidentals })}`;

	return `${rootText}${qualityText}${extensionText}${bassText}`;
}

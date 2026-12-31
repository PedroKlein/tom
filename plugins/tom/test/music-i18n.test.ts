import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { messages } from "../messages.ts";
import {
	type Accidental,
	formatBilingualTerm,
	formatChord,
	formatMusicTerm,
	formatNote,
	getMusicTerm,
	listMusicTerms,
	MUSIC_TERMS,
	type ParsedNote,
	type PitchLetter,
	parseChord,
	parseNote,
} from "../src/i18n/index.ts";

describe("messages.ts localization catalogs", () => {
	it("provides full EN and PT-BR parity with no missing or empty entries", () => {
		const enEntry = messages.translations.find((entry) => entry.locale === "en");
		const ptEntry = messages.translations.find((entry) => entry.locale === "pt-BR");

		assert.ok(enEntry !== undefined, "expected en catalog");
		assert.ok(ptEntry !== undefined, "expected pt-BR catalog");

		const enKeys = Object.keys(enEntry.messages).sort((a, b) => a.localeCompare(b));
		const ptKeys = Object.keys(ptEntry.messages).sort((a, b) => a.localeCompare(b));

		assert.deepEqual(ptKeys, enKeys);
		assert.ok(enKeys.length >= 100, `expected comprehensive UI catalog, got ${String(enKeys.length)} keys`);

		for (const key of enKeys) {
			const enVal: unknown = enEntry.messages[key];
			const ptVal: unknown = ptEntry.messages[key];

			assert.equal(typeof ptVal, typeof enVal, `type mismatch for key "${key}"`);

			if (typeof enVal === "string" && typeof ptVal === "string") {
				assert.ok(enVal.trim().length > 0, `empty en string for "${key}"`);
				assert.ok(ptVal.trim().length > 0, `empty pt-BR string for "${key}"`);
			}
		}
	});

	it("renders parameterized messages in both EN and PT-BR", () => {
		assert.equal(messages("weeklyKeyLabel", "F"), "Key of the week: F");
		assert.equal(messages("practiceMinutes", 35), "35 min");
		assert.equal(messages("transposeSemitones", 2), "+2 st");
		assert.equal(messages("transposeSemitones", -3), "-3 st");
		assert.equal(messages("rhythmBpmRange", 80, 120), "80–120 BPM");
		assert.equal(messages("transportTunerCents", 5), "+5 ct");
		assert.equal(messages("transportTunerCents", -4), "-4 ct");

		const ptEntry = messages.translations.find((entry) => entry.locale === "pt-BR");
		assert.ok(ptEntry !== undefined);

		const ptWeeklyKey = ptEntry.messages["weeklyKeyLabel"];
		assert.equal(typeof ptWeeklyKey, "function");

		if (typeof ptWeeklyKey === "function") {
			assert.equal((ptWeeklyKey as (key: string) => string)("F"), "Tom da semana: F");
		}

		const ptBarComment = ptEntry.messages["reviewBarComment"];
		assert.equal(typeof ptBarComment, "function");

		if (typeof ptBarComment === "function") {
			assert.equal((ptBarComment as (bar: number) => string)(14), "Compasso 14");
		}
	});

	it("includes human-only authorship copy in both locales", () => {
		const enEntry = messages.translations.find((entry) => entry.locale === "en");
		const ptEntry = messages.translations.find((entry) => entry.locale === "pt-BR");

		assert.ok(enEntry !== undefined && ptEntry !== undefined);
		assert.equal(typeof enEntry.messages["humanOnlyNotice"], "string");
		assert.equal(typeof ptEntry.messages["humanOnlyNotice"], "string");
		assert.match(String(enEntry.messages["humanOnlyNotice"]), /never writes/i);
		assert.match(String(ptEntry.messages["humanOnlyNotice"]), /nunca escreve/i);
	});
});

describe("note naming conventions (parseNote / formatNote)", () => {
	it("parses and formats letter system notes with accidentals and octaves", () => {
		assert.deepEqual(parseNote("C4"), { letter: "C", accidental: 0, octave: 4 });
		assert.deepEqual(parseNote("F#3"), { letter: "F", accidental: 1, octave: 3 });
		assert.deepEqual(parseNote("F♯3"), { letter: "F", accidental: 1, octave: 3 });
		assert.deepEqual(parseNote("Bb2"), { letter: "B", accidental: -1, octave: 2 });
		assert.deepEqual(parseNote("B♭2"), { letter: "B", accidental: -1, octave: 2 });
		assert.deepEqual(parseNote("C-1"), { letter: "C", accidental: 0, octave: -1 });
		assert.deepEqual(parseNote("G##4"), { letter: "G", accidental: 2, octave: 4 });
		assert.deepEqual(parseNote("Dbb"), { letter: "D", accidental: -2 });

		assert.equal(formatNote({ letter: "C", accidental: 0, octave: 4 }, { system: "letter" }), "C4");
		assert.equal(formatNote({ letter: "F", accidental: 1, octave: 3 }, { system: "letter" }), "F♯3");

		assert.equal(
			formatNote({ letter: "F", accidental: 1, octave: 3 }, { system: "letter", accidentals: "ascii" }),
			"F#3",
		);

		assert.equal(formatNote({ letter: "B", accidental: -1, octave: 2 }, { system: "letter" }), "B♭2");

		assert.equal(
			formatNote({ letter: "B", accidental: -1, octave: 2 }, { system: "letter", accidentals: "ascii" }),
			"Bb2",
		);
	});

	it("parses and formats solfege notes with and without accents", () => {
		const scale: readonly (readonly [PitchLetter, string])[] = [
			["C", "Dó"],
			["D", "Ré"],
			["E", "Mi"],
			["F", "Fá"],
			["G", "Sol"],
			["A", "Lá"],
			["B", "Si"],
		];

		for (const [letter, expected] of scale) {
			assert.equal(formatNote({ letter, accidental: 0 }, { system: "solfege" }), expected);
			assert.deepEqual(parseNote(expected), { letter, accidental: 0 });
		}

		assert.deepEqual(parseNote("Fá♯3"), { letter: "F", accidental: 1, octave: 3 });
		assert.deepEqual(parseNote("Fa#3"), { letter: "F", accidental: 1, octave: 3 });
		assert.deepEqual(parseNote("Si♭2"), { letter: "B", accidental: -1, octave: 2 });
		assert.deepEqual(parseNote("sib2"), { letter: "B", accidental: -1, octave: 2 });
		assert.deepEqual(parseNote("do4"), { letter: "C", accidental: 0, octave: 4 });

		assert.equal(formatNote({ letter: "F", accidental: 1 }, { system: "solfege" }), "Fá♯");
		assert.equal(formatNote({ letter: "B", accidental: -1 }, { system: "solfege" }), "Si♭");

		assert.equal(
			formatNote({ letter: "F", accidental: 1, octave: 3 }, { system: "solfege", accidentals: "ascii" }),
			"Fá#3",
		);
	});

	it("handles German H / B conventions, suffixes, and round-trips every pitch", () => {
		// German convention: B natural -> H, B flat -> B, B sharp -> H♯, B double-flat -> B♭.
		assert.equal(formatNote({ letter: "B", accidental: 0 }, { system: "german" }), "H");
		assert.equal(formatNote({ letter: "B", accidental: 0, octave: 3 }, { system: "german" }), "H3");
		assert.equal(formatNote({ letter: "B", accidental: -1 }, { system: "german" }), "B");
		assert.equal(formatNote({ letter: "B", accidental: -1, octave: 2 }, { system: "german" }), "B2");
		assert.equal(formatNote({ letter: "B", accidental: 1 }, { system: "german" }), "H♯");
		assert.equal(formatNote({ letter: "B", accidental: -2 }, { system: "german" }), "B♭");
		assert.equal(formatNote({ letter: "F", accidental: 1, octave: 3 }, { system: "german" }), "F♯3");
		assert.equal(formatNote({ letter: "E", accidental: -1 }, { system: "german" }), "E♭");

		assert.deepEqual(parseNote("H", "german"), { letter: "B", accidental: 0 });
		assert.deepEqual(parseNote("H3"), { letter: "B", accidental: 0, octave: 3 });
		assert.deepEqual(parseNote("B", "german"), { letter: "B", accidental: -1 });
		assert.deepEqual(parseNote("B2", "german"), { letter: "B", accidental: -1, octave: 2 });
		assert.deepEqual(parseNote("H#", "german"), { letter: "B", accidental: 1 });
		assert.deepEqual(parseNote("Bb", "german"), { letter: "B", accidental: -2 });
		assert.deepEqual(parseNote("Fis3", "german"), { letter: "F", accidental: 1, octave: 3 });
		assert.deepEqual(parseNote("Es", "german"), { letter: "E", accidental: -1 });
		assert.deepEqual(parseNote("As4", "german"), { letter: "A", accidental: -1, octave: 4 });
		assert.deepEqual(parseNote("Cis", "german"), { letter: "C", accidental: 1 });
		assert.deepEqual(parseNote("Bes", "german"), { letter: "B", accidental: -2 });

		const letters: readonly PitchLetter[] = ["C", "D", "E", "F", "G", "A", "B"];
		const accidentals: readonly Accidental[] = [-2, -1, 0, 1, 2];

		for (const letter of letters) {
			for (const accidental of accidentals) {
				const note: ParsedNote = { letter, accidental, octave: 4 };
				const formatted = formatNote(note, { system: "german" });
				assert.deepEqual(parseNote(formatted, "german"), note, `round-trip failed for ${formatted}`);
			}
		}
	});

	it("returns null for invalid note strings", () => {
		assert.equal(parseNote(""), null);
		assert.equal(parseNote("   "), null);
		assert.equal(parseNote("X4"), null);
		assert.equal(parseNote("C#abc"), null);
		assert.equal(parseNote("H4x", "german"), null);
	});
});

describe("chord symbol conventions (parseChord / formatChord)", () => {
	it("converts between International and Brazilian chord styles", () => {
		const pairs: readonly (readonly [string, string])[] = [
			["Cmaj7", "C7M"],
			["Cm7(b5)", "Cø"],
			["Cdim7", "C°"],
			["Cm7", "Cm7"],
			["C7", "C7"],
			["Csus4", "Csus4"],
			["Cadd9", "Cadd9"],
			["C6/9", "C6(9)"],
			["Cm(maj7)", "Cm(7M)"],
			["C7sus4", "C7(4)"],
			["Cmaj9", "C7M(9)"],
		];

		for (const [international, brazilian] of pairs) {
			const fromIntl = parseChord(international);
			const fromBr = parseChord(brazilian);

			assert.ok(fromIntl !== null, `failed to parse "${international}"`);
			assert.ok(fromBr !== null, `failed to parse "${brazilian}"`);
			assert.deepEqual(fromBr, fromIntl, `parsed mismatch for ${international} vs ${brazilian}`);

			assert.equal(formatChord(fromIntl, { style: "brazilian" }), brazilian);
			assert.equal(formatChord(fromBr, { style: "international" }), international);
		}
	});

	it("handles slash chords and altered extensions", () => {
		const slash = parseChord("D7/F#");
		assert.ok(slash !== null);
		assert.deepEqual(slash.root, { letter: "D", accidental: 0 });
		assert.equal(slash.quality, "7");
		assert.deepEqual(slash.bass, { letter: "F", accidental: 1 });
		assert.equal(formatChord(slash, { style: "international" }), "D7/F#");
		assert.equal(formatChord(slash, { style: "brazilian" }), "D7/F#");

		const sixNineSlash = parseChord("G6/9/B");
		assert.ok(sixNineSlash !== null);
		assert.equal(sixNineSlash.quality, "6/9");
		assert.deepEqual(sixNineSlash.bass, { letter: "B", accidental: 0 });
		assert.equal(formatChord(sixNineSlash, { style: "brazilian" }), "G6(9)/B");

		const flatNine = parseChord("G7(b9)");
		assert.ok(flatNine !== null);
		assert.deepEqual(flatNine.extensions, ["b9"]);
		assert.equal(formatChord(flatNine, { style: "international" }), "G7(b9)");
		assert.equal(formatChord(flatNine, { style: "brazilian" }), "G7(b9)");
		assert.equal(formatChord(flatNine, { style: "international", accidentals: "unicode" }), "G7(♭9)");

		const sharpEleven = parseChord("A7(#11)");
		assert.ok(sharpEleven !== null);
		assert.deepEqual(sharpEleven.extensions, ["#11"]);
		assert.equal(formatChord(sharpEleven, { style: "brazilian" }), "A7(#11)");

		const unparenthesized = parseChord("G7b9");
		assert.ok(unparenthesized !== null);
		assert.equal(formatChord(unparenthesized, { style: "international" }), "G7(b9)");

		const multiExt = parseChord("C7(b9, b13)");
		assert.ok(multiExt !== null);
		assert.deepEqual(multiExt.extensions, ["b9", "b13"]);
		assert.equal(formatChord(multiExt, { style: "brazilian" }), "C7(b9,b13)");
	});

	it("combines chord style with solfege and German note naming cleanly", () => {
		const cmaj7 = parseChord("Cmaj7");
		const cHalfDim = parseChord("Cm7(b5)");
		const d7OverFSharp = parseChord("D7/F#");
		const bHalfDim = parseChord("Bm7(b5)");
		const bFlatMaj7 = parseChord("Bbmaj7");

		assert.ok(
			cmaj7 !== null && cHalfDim !== null && d7OverFSharp !== null && bHalfDim !== null && bFlatMaj7 !== null,
		);

		assert.equal(formatChord(cmaj7, { noteNaming: "solfege", style: "brazilian" }), "Dó7M");
		assert.equal(formatChord(cHalfDim, { noteNaming: "solfege", style: "brazilian" }), "Dóø");
		assert.equal(formatChord(d7OverFSharp, { noteNaming: "solfege", style: "brazilian" }), "Ré7/Fá#");

		assert.equal(formatChord(bHalfDim, { noteNaming: "german", style: "international" }), "Hm7(b5)");
		assert.equal(formatChord(bHalfDim, { noteNaming: "german", style: "brazilian" }), "Hø");
		assert.equal(formatChord(bFlatMaj7, { noteNaming: "german", style: "brazilian" }), "B7M");

		const parsedSolfege = parseChord("Dó7M");
		assert.deepEqual(parsedSolfege, cmaj7);

		const parsedGermanAsus4 = parseChord("Asus4", "german");
		assert.ok(parsedGermanAsus4 !== null);
		assert.deepEqual(parsedGermanAsus4.root, { letter: "A", accidental: 0 });
		assert.equal(parsedGermanAsus4.quality, "sus4");

		const parsedFadd9 = parseChord("Fadd9");
		assert.ok(parsedFadd9 !== null);
		assert.deepEqual(parsedFadd9.root, { letter: "F", accidental: 0 });
		assert.equal(parsedFadd9.quality, "add9");
	});

	it("returns null for invalid chord strings", () => {
		assert.equal(parseChord(""), null);
		assert.equal(parseChord("Zmaj7"), null);
		assert.equal(parseChord("C7(invalid)"), null);
		assert.equal(parseChord("C7(b9"), null);
	});
});

describe("bilingual study mode terminology", () => {
	it("contains a well-formed glossary across all categories", () => {
		const ids = new Set<string>();
		const categories = new Set<string>();

		for (const term of MUSIC_TERMS) {
			assert.ok(!ids.has(term.id), `duplicate term id: ${term.id}`);
			ids.add(term.id);
			categories.add(term.category);
			assert.ok(term.en.trim().length > 0);
			assert.ok(term["pt-BR"].trim().length > 0);
		}

		assert.deepEqual(
			[...categories].sort((a, b) => a.localeCompare(b)),
			["mixing", "practice", "rhythm", "theory"],
		);

		assert.ok(listMusicTerms("theory").length >= 10);
		assert.ok(listMusicTerms("rhythm").length >= 8);
		assert.ok(listMusicTerms("mixing").length >= 8);
		assert.equal(getMusicTerm("secondary-dominant")?.["pt-BR"], "Dominante secundário");
		assert.equal(getMusicTerm("non-existent"), undefined);
	});

	it("formats terms in single-language and bilingual study modes", () => {
		assert.equal(formatMusicTerm("secondary-dominant", { locale: "en" }), "Secondary dominant");
		assert.equal(formatMusicTerm("secondary-dominant", { locale: "pt-BR" }), "Dominante secundário");

		assert.equal(
			formatMusicTerm("secondary-dominant", { bilingualMode: "pt-BR-en" }),
			"Dominante secundário / Secondary dominant",
		);

		assert.equal(
			formatMusicTerm("voice-leading", { bilingualMode: "en-pt-BR" }),
			"Voice leading / Condução de vozes",
		);

		assert.equal(
			formatMusicTerm("tritone-substitution", { bilingualMode: "pt-BR-en", separator: " · " }),
			"Substituição trítona · Tritone substitution",
		);

		// Deduplicates identical EN / PT-BR terms in bilingual mode.
		assert.equal(formatMusicTerm("clave", { bilingualMode: "pt-BR-en" }), "Clave");
		assert.equal(formatMusicTerm("vibrato", { bilingualMode: "en-pt-BR" }), "Vibrato");

		assert.equal(
			formatBilingualTerm({ en: "Half-diminished", "pt-BR": "Meio-diminuto" }, { bilingualMode: "pt-BR-en" }),
			"Meio-diminuto / Half-diminished",
		);
	});
});

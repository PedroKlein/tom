import type { ExternalMediaHandler } from "../audio/index.ts";
import type { MusicI18nPreferences, ParsedNote, PitchLetter } from "../i18n/index.ts";
import { formatChord, formatNote, parseChord, parseNote } from "../i18n/index.ts";

export type GuitarTuningId = "standard" | "drop-d" | "dadgad";

export interface GuitarTuning {
	readonly id: GuitarTuningId | "custom";
	readonly label: string;
	readonly shortName: string;
	/** Open string MIDI pitches ordered from string 6 (lowest) to string 1 (highest). */
	readonly midiNotes: readonly [number, number, number, number, number, number];
	/** Open string display labels ordered from string 6 (lowest) to string 1 (highest). */
	readonly stringLabels: readonly [string, string, string, string, string, string];
}

export const GUITAR_TUNINGS: Readonly<Record<GuitarTuningId, GuitarTuning>> = {
	standard: {
		id: "standard",
		label: "Standard (EADGBE)",
		shortName: "EADGBE",
		midiNotes: [40, 45, 50, 55, 59, 64],
		stringLabels: ["E", "A", "D", "G", "B", "e"],
	},
	"drop-d": {
		id: "drop-d",
		label: "Drop D (DADGBE)",
		shortName: "DADGBE",
		midiNotes: [38, 45, 50, 55, 59, 64],
		stringLabels: ["D", "A", "D", "G", "B", "e"],
	},
	dadgad: {
		id: "dadgad",
		label: "DADGAD",
		shortName: "DADGAD",
		midiNotes: [38, 45, 50, 55, 57, 62],
		stringLabels: ["D", "A", "D", "G", "A", "d"],
	},
};

const LETTER_SEMITONES: Readonly<Record<PitchLetter, number>> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

const PITCH_CLASS_SHARP: readonly ParsedNote[] = [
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

const PITCH_CLASS_FLAT: readonly ParsedNote[] = [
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

const INTERVAL_NAMES: readonly string[] = ["R", "b9", "9", "b3", "3", "11", "b5", "5", "b13", "6", "b7", "7"];

export function noteToPitchClass(note: ParsedNote): number {
	return (((LETTER_SEMITONES[note.letter] + note.accidental) % 12) + 12) % 12;
}

export function midiToParsedNote(midi: number, preferFlats = false): ParsedNote {
	const pc = ((midi % 12) + 12) % 12;
	const octave = Math.floor(midi / 12) - 1;
	const base = (preferFlats ? PITCH_CLASS_FLAT : PITCH_CLASS_SHARP)[pc] ?? { letter: "C", accidental: 0 };

	return { ...base, octave };
}

export function formatMidiNoteName(
	midi: number,
	i18n?: MusicI18nPreferences,
	options?: { readonly includeOctave?: boolean; readonly preferFlats?: boolean },
): string {
	const full = midiToParsedNote(midi, options?.preferFlats ?? false);

	const note: ParsedNote =
		options?.includeOctave === false ? { letter: full.letter, accidental: full.accidental } : full;

	return formatNote(note, {
		system: i18n?.noteNaming ?? "letter",
		accidentals: i18n?.accidentalStyle ?? "unicode",
	});
}

export function clampCapo(capo: number): number {
	if (!Number.isFinite(capo)) {
		return 0;
	}

	return Math.max(0, Math.min(12, Math.round(capo)));
}

const OPEN_STRING_RE = /^([A-Ga-g])([#b]?)(-?\d)$/u;

// Six open strings with octaves, such as alphaTex's "E4 C4 G3 D3 A2 E2" (highest first) or "E2 A2 D3 G3 B3 E4".
function tuningFromNotes(raw: string): GuitarTuning | undefined {
	const parts = raw.trim().split(/[\s,]+/u);

	const midis: number[] = [];

	for (const part of parts) {
		const match = OPEN_STRING_RE.exec(part);

		if (match === null) {
			return undefined;
		}

		const letter = (match[1] ?? "C").toUpperCase() as PitchLetter;
		const accidental = { "#": 1, b: -1 }[match[2] ?? ""] ?? 0;

		midis.push(12 * (Number(match[3]) + 1) + LETTER_SEMITONES[letter] + accidental);
	}

	if (midis.length !== 6) {
		return undefined;
	}

	const lowToHigh = (midis[0] ?? 0) <= (midis[5] ?? 0) ? midis : [...midis].reverse();
	const names = lowToHigh.map((midi) => formatMidiNoteName(midi, undefined, { includeOctave: false }));

	const builtin = Object.values<GuitarTuning>(GUITAR_TUNINGS).find((tuning) =>
		tuning.midiNotes.every((midi, index) => midi === lowToHigh[index]),
	);

	if (builtin !== undefined) {
		return builtin;
	}

	return {
		id: "custom",
		label: names.join(" "),
		shortName: names.join(""),
		midiNotes: lowToHigh as unknown as GuitarTuning["midiNotes"],
		stringLabels: [...names.slice(0, 5), (names[5] ?? "").toLowerCase()] as unknown as GuitarTuning["stringLabels"],
	};
}

export function parseGuitarTuning(raw?: string): GuitarTuning {
	if (raw === undefined || raw.trim().length === 0) {
		return GUITAR_TUNINGS.standard;
	}

	const fromNotes = tuningFromNotes(raw);

	if (fromNotes !== undefined) {
		return fromNotes;
	}

	const normalized = raw.trim().toLowerCase();
	const letters = normalized.replace(/[\s,-]/g, "");

	if (normalized.includes("dadgad") || letters === "dadgad") {
		return GUITAR_TUNINGS.dadgad;
	}

	if (normalized.includes("drop d") || normalized.includes("drop-d") || letters === "dadgbe") {
		return GUITAR_TUNINGS["drop-d"];
	}

	if (normalized.includes("standard") || letters === "eadgbe") {
		return GUITAR_TUNINGS.standard;
	}

	return GUITAR_TUNINGS.standard;
}

export interface FretboardNoteInfo {
	/** 0 = string 6 (lowest), 5 = string 1 (highest). */
	readonly stringIndex: number;
	/** Physical fret number on the neck (0 = open / nut, >= capo when capo > 0). */
	readonly physicalFret: number;
	/** Fret number relative to the capo (0 = open at capo). */
	readonly relativeFret: number;
	readonly midi: number;
	readonly pitchClass: number;
	readonly noteLabel: string;
	readonly intervalLabel: string | null;
	readonly isRoot: boolean;
}

export function computeFretboardNote(
	stringIndex: number,
	relativeFret: number,
	tuning: GuitarTuning,
	capo = 0,
	options?: { readonly rootPitchClass?: number; readonly i18n?: MusicI18nPreferences; readonly preferFlats?: boolean },
): FretboardNoteInfo {
	const safeCapo = clampCapo(capo);
	const clampedString = Math.max(0, Math.min(5, Math.round(stringIndex)));
	const openMidi = tuning.midiNotes[clampedString] ?? 40;
	const physicalFret = Math.max(0, Math.round(relativeFret)) + safeCapo;
	const midi = openMidi + physicalFret;
	const pitchClass = ((midi % 12) + 12) % 12;

	let intervalLabel: string | null = null;
	let isRoot = false;

	if (options?.rootPitchClass !== undefined) {
		const semitoneOffset = (((pitchClass - options.rootPitchClass) % 12) + 12) % 12;
		intervalLabel = INTERVAL_NAMES[semitoneOffset] ?? null;
		isRoot = semitoneOffset === 0;
	}

	return {
		stringIndex: clampedString,
		physicalFret,
		relativeFret: Math.max(0, Math.round(relativeFret)),
		midi,
		pitchClass,
		noteLabel: formatMidiNoteName(midi, options?.i18n, {
			includeOctave: false,
			...(options?.preferFlats !== undefined ? { preferFlats: options.preferFlats } : {}),
		}),
		intervalLabel,
		isRoot,
	};
}

export interface GuitarChordVoicing {
	readonly rawChord: string;
	readonly formattedChord: string;
	/** Physical frets ordered string 6 -> string 1 (`null` = muted `x`). */
	readonly frets: readonly (number | null)[];
	/** Left-hand finger numbers (`1`..`4`, `null` = open/muted). */
	readonly fingers: readonly (number | null)[];
	readonly baseFret: number;
	readonly barreFret?: number;
	readonly rootPitchClass: number;
	readonly intervals: readonly (string | null)[];
	readonly voicingCode: string;
}

interface BuiltinVoicingShape {
	readonly frets: readonly [number | null, number | null, number | null, number | null, number | null, number | null];
	readonly fingers: readonly [
		number | null,
		number | null,
		number | null,
		number | null,
		number | null,
		number | null,
	];
	readonly barreFret?: number;
}

const STANDARD_VOICINGS: Readonly<Record<string, BuiltinVoicingShape>> = {
	"A7(b13)": { frets: [5, null, 5, 6, 6, null], fingers: [1, null, 2, 3, 4, null] },
	Dm7: { frets: [null, 5, 7, 5, 6, 5], fingers: [null, 1, 3, 1, 2, 1], barreFret: 5 },
	Dm6: { frets: [null, 5, 7, 4, 6, null], fingers: [null, 2, 4, 1, 3, null] },
	"E7(b9)": { frets: [null, 7, 6, 7, 6, null], fingers: [null, 3, 1, 4, 2, null] },
	Cmaj7: { frets: [null, 3, 5, 4, 5, 3], fingers: [null, 1, 3, 2, 4, 1], barreFret: 3 },
	"Bm7(b5)": { frets: [null, 2, 3, 2, 3, null], fingers: [null, 1, 3, 2, 4, null] },
	E7: { frets: [0, 2, 0, 1, 0, 0], fingers: [null, 2, null, 1, null, null] },
	Am7: { frets: [5, null, 5, 5, 5, null], fingers: [1, null, 2, 3, 4, null] },
	Dmaj7: { frets: [null, 5, 7, 6, 7, 5], fingers: [null, 1, 3, 2, 4, 1], barreFret: 5 },
	Bbdim7: { frets: [6, null, 5, 6, 5, null], fingers: [2, null, 1, 3, 1, null] },
	Gmaj7: { frets: [3, null, 4, 4, 3, null], fingers: [1, null, 3, 4, 2, null] },
	Fmaj7: { frets: [1, null, 2, 2, 1, null], fingers: [1, null, 3, 4, 2, null] },
	C: { frets: [null, 3, 2, 0, 1, 0], fingers: [null, 3, 2, null, 1, null] },
	G: { frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, null, null, null, 3] },
	D: { frets: [null, null, 0, 2, 3, 2], fingers: [null, null, null, 1, 3, 2] },
	A: { frets: [null, 0, 2, 2, 2, 0], fingers: [null, null, 1, 2, 3, null] },
	E: { frets: [0, 2, 2, 1, 0, 0], fingers: [null, 2, 3, 1, null, null] },
	Em: { frets: [0, 2, 2, 0, 0, 0], fingers: [null, 2, 3, null, null, null] },
	Am: { frets: [null, 0, 2, 2, 1, 0], fingers: [null, null, 2, 3, 1, null] },
	Dm: { frets: [null, null, 0, 2, 3, 1], fingers: [null, null, null, 2, 3, 1] },
};

function chordTargetPitchClasses(rawChord: string): { readonly rootPc: number; readonly pcs: readonly number[] } {
	const parsed = parseChord(rawChord);

	if (parsed === null) {
		const rootNote = parseNote(rawChord.slice(0, 2)) ?? parseNote(rawChord.slice(0, 1));
		const rootPc = rootNote !== null ? noteToPitchClass(rootNote) : 0;

		return { rootPc, pcs: [rootPc, (rootPc + 4) % 12, (rootPc + 7) % 12] };
	}

	const rootPc = noteToPitchClass(parsed.root);
	let intervals: number[];

	switch (parsed.quality) {
		case "min":
			intervals = [0, 3, 7];
			break;
		case "m7":
		case "m9":
		case "m11":
		case "m13":
			intervals = [0, 3, 7, 10];
			break;
		case "m6":
			intervals = [0, 3, 7, 9];
			break;
		case "m7b5":
			intervals = [0, 3, 6, 10];
			break;
		case "dim":
		case "dim7":
			intervals = [0, 3, 6, 9];
			break;
		case "maj7":
		case "maj9":
			intervals = [0, 4, 7, 11];
			break;
		case "7":
		case "9":
		case "11":
		case "13":
			intervals = [0, 4, 7, 10];
			break;
		case "6":
		case "6/9":
			intervals = [0, 4, 7, 9];
			break;
		case "sus4":
			intervals = [0, 5, 7];
			break;
		case "sus2":
			intervals = [0, 2, 7];
			break;
		case "7sus4":
			intervals = [0, 5, 7, 10];
			break;
		case "aug":
			intervals = [0, 4, 8];
			break;
		case "aug7":
			intervals = [0, 4, 8, 10];
			break;
		case "mMaj7":
			intervals = [0, 3, 7, 11];
			break;
		case "add9":
			intervals = [0, 4, 7, 2];
			break;
		case "madd9":
			intervals = [0, 3, 7, 2];
			break;
		case "5":
			intervals = [0, 7];
			break;
		case "maj":
			intervals = [0, 4, 7];
			break;
	}

	for (const ext of parsed.extensions) {
		const cleaned = ext.replace(/[()]/gu, "").toLowerCase();

		if (cleaned === "b13") {
			intervals.push(8);
		} else if (cleaned === "b9") {
			intervals.push(1);
		} else if (cleaned === "#9") {
			intervals.push(3);
		} else if (cleaned === "#11" || cleaned === "b5") {
			intervals.push(6);
		}
	}

	return {
		rootPc,
		pcs: [...new Set(intervals.map((step) => (rootPc + step) % 12))],
	};
}

function buildFallbackVoicing(
	rawChord: string,
	tuning: GuitarTuning,
	capo: number,
): {
	readonly frets: readonly (number | null)[];
	readonly fingers: readonly (number | null)[];
	readonly rootPc: number;
} {
	const { rootPc, pcs } = chordTargetPitchClasses(rawChord);
	const pcSet = new Set(pcs);

	// Find lowest comfortable root on string 6 or 5 at or above capo.
	let anchorFret = capo;

	for (const stringIdx of [0, 1]) {
		const openMidi = tuning.midiNotes[stringIdx] ?? 40;

		for (let fret = capo; fret <= capo + 9; fret += 1) {
			if ((openMidi + fret) % 12 === rootPc) {
				anchorFret = fret;
				break;
			}
		}

		if (anchorFret > capo) {
			break;
		}
	}

	const minFret = Math.max(capo, anchorFret - 1);
	const maxFret = Math.min(14, anchorFret + 3);
	const frets: (number | null)[] = [];
	const fingers: (number | null)[] = [];
	let fingerCounter = 1;

	for (let s = 0; s < 6; s += 1) {
		const openMidi = tuning.midiNotes[s] ?? 40;
		let chosen: number | null = null;

		if ((openMidi + capo) % 12 === rootPc && s <= 1) {
			chosen = capo;
		} else {
			for (let f = minFret; f <= maxFret; f += 1) {
				if (pcSet.has((openMidi + f) % 12)) {
					chosen = f;
					break;
				}
			}
		}

		frets.push(chosen);

		if (chosen === null || chosen === capo) {
			fingers.push(null);
		} else {
			fingers.push(Math.min(4, fingerCounter));
			fingerCounter += 1;
		}
	}

	return { frets, fingers, rootPc };
}

export function resolveGuitarVoicing(
	rawChord: string,
	tuning: GuitarTuning,
	capo = 0,
	i18n?: MusicI18nPreferences,
): GuitarChordVoicing {
	const safeCapo = clampCapo(capo);
	const parsed = parseChord(rawChord);

	const formattedChord =
		parsed !== null && i18n !== undefined
			? formatChord(parsed, {
					style: i18n.chordStyle,
					noteNaming: i18n.noteNaming,
					accidentals: i18n.accidentalStyle ?? "unicode",
				})
			: rawChord;

	const canonicalKey =
		parsed !== null ? formatChord(parsed, { style: "international", accidentals: "ascii" }) : rawChord;

	const builtin = STANDARD_VOICINGS[rawChord] ?? STANDARD_VOICINGS[canonicalKey];
	const { rootPc } = chordTargetPitchClasses(rawChord);

	let frets: readonly (number | null)[];
	let fingers: readonly (number | null)[];
	let barreFret: number | undefined;

	if (builtin !== undefined && tuning.id === "standard") {
		const canUsePhysical = builtin.frets.every((fret) => fret === null || fret >= safeCapo);

		if (canUsePhysical) {
			frets = builtin.frets;
			fingers = builtin.fingers;
			barreFret = builtin.barreFret;
		} else {
			// Shift chord shape above the capo while preserving sounding pitch class if needed via fallback.
			const fallback = buildFallbackVoicing(rawChord, tuning, safeCapo);
			frets = fallback.frets;
			fingers = fallback.fingers;
		}
	} else {
		const fallback = buildFallbackVoicing(rawChord, tuning, safeCapo);
		frets = fallback.frets;
		fingers = fallback.fingers;
	}

	const playedFrets = frets.filter((f): f is number => f !== null && f > safeCapo);
	const minPlayed = playedFrets.length > 0 ? Math.min(...playedFrets) : safeCapo + 1;
	const maxPlayed = playedFrets.length > 0 ? Math.max(...playedFrets) : safeCapo + 4;
	const baseFret = maxPlayed <= safeCapo + 4 ? Math.max(1, safeCapo + 1) : minPlayed;

	const intervals = frets.map((fret, stringIndex) => {
		if (fret === null) {
			return null;
		}

		const openMidi = tuning.midiNotes[stringIndex] ?? 40;
		const pc = (((openMidi + fret) % 12) + 12) % 12;
		const semitoneOffset = (((pc - rootPc) % 12) + 12) % 12;

		return INTERVAL_NAMES[semitoneOffset] ?? null;
	});

	const voicingCode = frets.map((f) => (f === null ? "x" : String(f))).join(" ");

	return {
		rawChord,
		formattedChord,
		frets,
		fingers,
		baseFret,
		...(barreFret !== undefined ? { barreFret } : {}),
		rootPitchClass: rootPc,
		intervals,
		voicingCode,
	};
}

export interface GuitarVideoCallout {
	readonly id: string;
	readonly startBar: number;
	readonly endBar: number;
	readonly startSec: number;
	readonly endSec: number;
	readonly chord: string;
	readonly title: string;
	readonly detail: string;
	readonly fingers: readonly {
		/** 1 (high e) .. 6 (low E) */
		readonly stringNumber: number;
		readonly fret: number;
		readonly finger: number;
	}[];
}

export function getActiveVideoCallout(
	callouts: readonly GuitarVideoCallout[],
	activeBar: number,
	timeSec?: number,
): GuitarVideoCallout | null {
	for (const item of callouts) {
		if (activeBar >= item.startBar && activeBar <= item.endBar) {
			return item;
		}
	}

	if (timeSec !== undefined) {
		for (const item of callouts) {
			if (timeSec >= item.startSec && timeSec <= item.endSec) {
				return item;
			}
		}
	}

	return callouts[0] ?? null;
}

export interface VideoElementLike {
	currentTime: number;
	duration: number;
	playbackRate: number;
	volume: number;
	play(): Promise<void> | void;
	pause(): void;
}

export function createVideoExternalMediaHandler(video: VideoElementLike): ExternalMediaHandler {
	return {
		get backingTrackDuration(): number {
			return Number.isFinite(video.duration) ? video.duration : 0;
		},
		set backingTrackDuration(_value: number) {
			// HTMLMediaElement duration is read-only; StemMixer manages canonical length.
		},
		get playbackRate(): number {
			return video.playbackRate;
		},
		set playbackRate(value: number) {
			video.playbackRate = value;
		},
		get masterVolume(): number {
			return video.volume;
		},
		set masterVolume(value: number) {
			video.volume = Math.max(0, Math.min(1, value));
		},
		play(): void {
			void video.play();
		},
		pause(): void {
			video.pause();
		},
		seekTo(timeSec: number): void {
			video.currentTime = Math.max(0, timeSec);
		},
		getCurrentTime(): number {
			return video.currentTime;
		},
	};
}

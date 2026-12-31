import type { EarDrill, EarDrillAttempt } from "../domain/index.ts";
import {
	formatChord,
	formatNote,
	type MusicI18nPreferences,
	type ParsedChord,
	type ParsedNote,
	type PitchLetter,
	parseNote,
} from "../i18n/index.ts";

export const EAR_TRAINING_MODES = ["chord-qualities", "scale-degrees", "eq-frequency"] as const;
export type EarTrainingMode = (typeof EAR_TRAINING_MODES)[number];

export const CANONICAL_EQ_BANDS_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;
export type CanonicalEqBandHz = (typeof CANONICAL_EQ_BANDS_HZ)[number];

export type EqSourceType = "pink-noise" | "harmonic-chord";

export interface EarOption {
	readonly id: string;
	readonly label: string;
	readonly detail?: string;
	readonly shortcut: string;
}

export interface FunctionalEarPrompt {
	readonly id: string;
	readonly mode: "scale-degrees" | "chord-qualities";
	readonly key: string;
	readonly keyLabel: string;
	readonly categoryKey: string;
	readonly promptText: string;
	readonly cadenceMidi: readonly (readonly number[])[];
	readonly targetMidi: readonly number[];
	readonly correctOptionId: string;
	readonly options: readonly EarOption[];
}

export interface EqEarPrompt {
	readonly id: string;
	readonly mode: "eq-frequency";
	readonly categoryKey: string;
	readonly targetFrequencyHz: CanonicalEqBandHz;
	readonly gainDb: number;
	readonly qFactor: number;
	readonly sourceType: EqSourceType;
	readonly promptText: string;
	readonly correctOptionId: string;
	readonly options: readonly EarOption[];
}

export type EarPrompt = FunctionalEarPrompt | EqEarPrompt;

export interface EarCategoryStats {
	readonly attempts: number;
	readonly correct: number;
	readonly accuracyPercent: number;
}

export interface EarTrainingStats {
	readonly totalAttempts: number;
	readonly correctAttempts: number;
	readonly accuracyPercent: number;
	readonly currentStreak: number;
	readonly bestStreak: number;
	readonly byCategory: Readonly<Record<string, EarCategoryStats>>;
}

export interface EarAnswerResult {
	readonly correct: boolean;
	readonly selectedOptionId: string;
	readonly correctOptionId: string;
	readonly categoryKey: string;
	readonly stats: EarTrainingStats;
}

export interface EarPlaybackResult {
	readonly played: boolean;
	readonly reason?: "audio-unavailable" | "playback-error";
}

export type ByEarSnippetStatus = "draft" | "verifying" | "held";

export interface ByEarSnippet {
	readonly id: string;
	readonly title: string;
	readonly instrumentLabel: string;
	readonly key: string;
	readonly snippetBars: number;
	readonly barRangeLabel?: string;
	readonly status: ByEarSnippetStatus;
	readonly verifiedPercent: number;
	readonly sourceUrl?: string;
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

const LETTER_TO_SEMITONE: Readonly<Record<PitchLetter, number>> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

const FLAT_KEY_NAMES = new Set(["F", "Bb", "Eb", "Ab", "Db", "Gb", "Cb"]);

const SHARP_NOTES: readonly ParsedNote[] = [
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

const FLAT_NOTES: readonly ParsedNote[] = [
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

const MAJOR_SCALE_SEMITONES: readonly number[] = [0, 2, 4, 5, 7, 9, 11];

const FALLBACK_DEGREE = { degree: "1", semitones: 0, solfege: "Do", role: "Tonic" } as const;

const DEGREE_DEFINITIONS: readonly {
	readonly degree: string;
	readonly semitones: number;
	readonly solfege: string;
	readonly role: string;
}[] = [
	FALLBACK_DEGREE,
	{ degree: "2", semitones: 2, solfege: "Re", role: "Supertonic" },
	{ degree: "3", semitones: 4, solfege: "Mi", role: "Mediant" },
	{ degree: "4", semitones: 5, solfege: "Fa", role: "Subdominant" },
	{ degree: "5", semitones: 7, solfege: "Sol", role: "Dominant" },
	{ degree: "6", semitones: 9, solfege: "La", role: "Submediant" },
	{ degree: "7", semitones: 11, solfege: "Ti", role: "Leading tone" },
];

interface FunctionalChordTemplate {
	readonly id: string;
	readonly roman: string;
	readonly rootOffset: number;
	readonly quality: ParsedChord["quality"];
	readonly extensions: readonly string[];
	readonly intervals: readonly number[];
}

const FALLBACK_CHORD_TEMPLATE: FunctionalChordTemplate = {
	id: "ii-half-dim",
	roman: "iiø",
	rootOffset: 2,
	quality: "m7b5",
	extensions: [],
	intervals: [0, 3, 6, 10],
};

const FUNCTIONAL_CHORD_TEMPLATES: readonly FunctionalChordTemplate[] = [
	FALLBACK_CHORD_TEMPLATE,
	{ id: "vi7", roman: "vi7", rootOffset: 9, quality: "m7", extensions: [], intervals: [0, 3, 7, 10] },
	{ id: "V7-of-ii", roman: "V7/ii", rootOffset: 9, quality: "7", extensions: ["b9"], intervals: [0, 4, 7, 10, 13] },
	{ id: "IVmaj7", roman: "IV7M", rootOffset: 5, quality: "maj7", extensions: [], intervals: [0, 4, 7, 11] },
	{ id: "ii7", roman: "ii7", rootOffset: 2, quality: "m7", extensions: [], intervals: [0, 3, 7, 10] },
	{ id: "V7", roman: "V7", rootOffset: 7, quality: "7", extensions: [], intervals: [0, 4, 7, 10] },
	{ id: "iii7", roman: "iii7", rootOffset: 4, quality: "m7", extensions: [], intervals: [0, 3, 7, 10] },
	{ id: "Imaj7", roman: "I7M", rootOffset: 0, quality: "maj7", extensions: [], intervals: [0, 4, 7, 11] },
];

const EQ_BAND_DESCRIPTORS: Readonly<Record<CanonicalEqBandHz, string>> = {
	125: "Warmth / Bass",
	250: "Low-mid mud",
	500: "Boxiness",
	1000: "Nasal / Core",
	2000: "Attack / Bite",
	4000: "Presence",
	8000: "Air / Sibilance",
};

export function formatEqFrequencyHz(hz: number): string {
	if (hz >= 1000) {
		const khz = hz / 1000;

		return `${Number.isInteger(khz) ? String(khz) : khz.toFixed(1)} kHz`;
	}

	return `${String(hz)} Hz`;
}

export function noteToSemitone(note: ParsedNote): number {
	return (((LETTER_TO_SEMITONE[note.letter] + note.accidental) % 12) + 12) % 12;
}

export function keyToRootMidi(key: string, octave = 4): number {
	const parsed = parseNote(key);
	const semitone = parsed === null ? 0 : noteToSemitone(parsed);

	return (octave + 1) * 12 + semitone;
}

export function midiToFrequencyHz(midi: number): number {
	return 440 * 2 ** ((midi - 69) / 12);
}

function semitoneToParsedNote(semitone: number, preferFlats: boolean): ParsedNote {
	const idx = ((semitone % 12) + 12) % 12;
	const table = preferFlats ? FLAT_NOTES : SHARP_NOTES;

	return table[idx] ?? { letter: "C", accidental: 0 };
}

export function buildKeyCadenceMidi(key: string): readonly (readonly number[])[] {
	const root = keyToRootMidi(key, 3);
	const chordI = [root, root + 4, root + 7, root + 12];
	const chordIV = [root + 5, root + 9, root + 12, root + 17];
	const chordV = [root + 7, root + 11, root + 14, root + 17];

	return [chordI, chordIV, chordV, chordI];
}

function pickDistinctIndices(total: number, correctIndex: number, count: number, seed: number): number[] {
	const chosen = new Set<number>([correctIndex]);
	let state = (seed * 1664525 + 1013904223) >>> 0;

	while (chosen.size < Math.min(count, total)) {
		state = (state * 1664525 + 1013904223) >>> 0;
		chosen.add(state % total);
	}

	const list = [...chosen];

	for (let i = list.length - 1; i > 0; i -= 1) {
		state = (state * 1664525 + 1013904223) >>> 0;
		const j = state % (i + 1);
		const a = list[i];
		const b = list[j];
		if (a !== undefined && b !== undefined) {
			list[i] = b;
			list[j] = a;
		}
	}

	return list;
}

export function createFunctionalDegreePrompt(
	key: string,
	options?: {
		readonly promptIndex?: number;
		readonly targetDegreeIndex?: number;
		readonly i18n?: MusicI18nPreferences;
	},
): FunctionalEarPrompt {
	const promptIndex = options?.promptIndex ?? 0;
	const preferFlats = FLAT_KEY_NAMES.has(key);
	const rootMidi = keyToRootMidi(key, 4);
	const keyParsed = parseNote(key) ?? { letter: "C" as const, accidental: 0 as const };

	const keyLabel = formatNote(keyParsed, {
		system: options?.i18n?.noteNaming ?? "letter",
		accidentals: options?.i18n?.accidentalStyle ?? "ascii",
	});

	const targetIdx =
		options?.targetDegreeIndex !== undefined
			? ((options.targetDegreeIndex % DEGREE_DEFINITIONS.length) + DEGREE_DEFINITIONS.length) %
				DEGREE_DEFINITIONS.length
			: (promptIndex * 3 + 2) % DEGREE_DEFINITIONS.length;

	const targetDef = DEGREE_DEFINITIONS[targetIdx] ?? FALLBACK_DEGREE;
	const chosenIndices = pickDistinctIndices(DEGREE_DEFINITIONS.length, targetIdx, 4, promptIndex + 17);
	const rootSemitone = noteToSemitone(keyParsed);

	const earOptions: EarOption[] = chosenIndices.map((degIdx, slotIdx) => {
		const def = DEGREE_DEFINITIONS[degIdx] ?? FALLBACK_DEGREE;
		const note = semitoneToParsedNote(rootSemitone + (MAJOR_SCALE_SEMITONES[degIdx] ?? 0), preferFlats);

		const formattedNote = formatNote(note, {
			system: options?.i18n?.noteNaming ?? "letter",
			accidentals: options?.i18n?.accidentalStyle ?? "ascii",
		});

		return {
			id: `deg-${def.degree}`,
			label: `${def.degree} · ${def.solfege} (${formattedNote})`,
			detail: def.role,
			shortcut: String(slotIdx + 1),
		};
	});

	return {
		id: `ear-deg-${key}-${String(promptIndex)}`,
		mode: "scale-degrees",
		key,
		keyLabel,
		categoryKey: `degree-${targetDef.degree}`,
		promptText: `Identify the scale degree heard after the I–IV–V–I cadence in ${keyLabel}.`,
		cadenceMidi: buildKeyCadenceMidi(key),
		targetMidi: [rootMidi + targetDef.semitones],
		correctOptionId: `deg-${targetDef.degree}`,
		options: earOptions,
	};
}

export function createChordQualityPrompt(
	key: string,
	options?: {
		readonly promptIndex?: number;
		readonly targetTemplateIndex?: number;
		readonly i18n?: MusicI18nPreferences;
	},
): FunctionalEarPrompt {
	const promptIndex = options?.promptIndex ?? 0;
	const preferFlats = FLAT_KEY_NAMES.has(key);
	const rootMidi = keyToRootMidi(key, 3);
	const keyParsed = parseNote(key) ?? { letter: "D" as const, accidental: 0 as const };
	const rootSemitone = noteToSemitone(keyParsed);
	const chordStyle = options?.i18n?.chordStyle ?? "brazilian";
	const noteNaming = options?.i18n?.noteNaming ?? "letter";
	const accidentals = options?.i18n?.accidentalStyle ?? "ascii";

	const keyLabel = formatNote(keyParsed, { system: noteNaming, accidentals });

	const tonicChordLabel = formatChord(
		{ root: keyParsed, quality: "maj7", extensions: [] },
		{ style: chordStyle, noteNaming, accidentals },
	);

	const targetIdx =
		options?.targetTemplateIndex !== undefined
			? ((options.targetTemplateIndex % FUNCTIONAL_CHORD_TEMPLATES.length) + FUNCTIONAL_CHORD_TEMPLATES.length) %
				FUNCTIONAL_CHORD_TEMPLATES.length
			: promptIndex % FUNCTIONAL_CHORD_TEMPLATES.length;

	const targetTpl = FUNCTIONAL_CHORD_TEMPLATES[targetIdx] ?? FALLBACK_CHORD_TEMPLATE;

	const chosenIndices =
		promptIndex === 0 && options?.targetTemplateIndex === undefined
			? [0, 1, 2, 3]
			: pickDistinctIndices(FUNCTIONAL_CHORD_TEMPLATES.length, targetIdx, 4, promptIndex + 31);

	const earOptions: EarOption[] = chosenIndices.map((tplIdx, slotIdx) => {
		const tpl = FUNCTIONAL_CHORD_TEMPLATES[tplIdx] ?? FALLBACK_CHORD_TEMPLATE;
		const chordRoot = semitoneToParsedNote(rootSemitone + tpl.rootOffset, preferFlats);

		const chordText = formatChord(
			{ root: chordRoot, quality: tpl.quality, extensions: tpl.extensions },
			{ style: chordStyle, noteNaming, accidentals },
		);

		const roman = chordStyle === "brazilian" ? tpl.roman : tpl.roman.replaceAll("7M", "maj7");

		return {
			id: tpl.id,
			label: `${roman} · ${chordText}`,
			shortcut: String(slotIdx + 1),
		};
	});

	return {
		id: `ear-chord-${key}-${String(promptIndex)}`,
		mode: "chord-qualities",
		key,
		keyLabel,
		categoryKey: targetTpl.id,
		promptText: `Identify the chord quality & function heard after I (${tonicChordLabel}).`,
		cadenceMidi: buildKeyCadenceMidi(key),
		targetMidi: targetTpl.intervals.map((interval) => rootMidi + targetTpl.rootOffset + interval),
		correctOptionId: targetTpl.id,
		options: earOptions,
	};
}

export function createEqFrequencyPrompt(options?: {
	readonly promptIndex?: number;
	readonly targetFrequencyHz?: CanonicalEqBandHz;
	readonly gainDb?: number;
	readonly sourceType?: EqSourceType;
}): EqEarPrompt {
	const promptIndex = options?.promptIndex ?? 0;

	const targetFrequencyHz: CanonicalEqBandHz =
		options?.targetFrequencyHz ?? CANONICAL_EQ_BANDS_HZ[(promptIndex * 2 + 1) % CANONICAL_EQ_BANDS_HZ.length] ?? 250;

	const gainDb = options?.gainDb ?? (promptIndex % 2 === 0 ? 6 : -6);
	const sourceType: EqSourceType = options?.sourceType ?? "pink-noise";
	const qFactor = 2.4;

	const targetIdx = CANONICAL_EQ_BANDS_HZ.indexOf(targetFrequencyHz);
	const chosenIndices = pickDistinctIndices(CANONICAL_EQ_BANDS_HZ.length, Math.max(0, targetIdx), 4, promptIndex + 53);
	const sortedChosen = [...chosenIndices].sort((a, b) => a - b);

	const earOptions: EarOption[] = sortedChosen.map((bandIdx, slotIdx) => {
		const hz = CANONICAL_EQ_BANDS_HZ[bandIdx] ?? 1000;

		return {
			id: `eq-${String(hz)}`,
			label: formatEqFrequencyHz(hz),
			detail: EQ_BAND_DESCRIPTORS[hz],
			shortcut: String(slotIdx + 1),
		};
	});

	const direction = gainDb >= 0 ? `+${String(gainDb)} dB boost` : `${String(gainDb)} dB cut`;
	const sourceLabel = sourceType === "pink-noise" ? "pink noise" : "harmonic chord";

	return {
		id: `ear-eq-${String(targetFrequencyHz)}-${String(promptIndex)}`,
		mode: "eq-frequency",
		categoryKey: `${String(targetFrequencyHz)}Hz`,
		targetFrequencyHz,
		gainDb,
		qFactor,
		sourceType,
		promptText: `Spot the ${direction} peaking EQ band on ${sourceLabel} (Flat reference → EQ).`,
		correctOptionId: `eq-${String(targetFrequencyHz)}`,
		options: earOptions,
	};
}

export function createInitialEarStats(): EarTrainingStats {
	return {
		totalAttempts: 0,
		correctAttempts: 0,
		accuracyPercent: 0,
		currentStreak: 0,
		bestStreak: 0,
		byCategory: {},
	};
}

export function gradeEarAnswer(stats: EarTrainingStats, prompt: EarPrompt, selectedOptionId: string): EarAnswerResult {
	const correct = selectedOptionId === prompt.correctOptionId;
	const totalAttempts = stats.totalAttempts + 1;
	const correctAttempts = stats.correctAttempts + (correct ? 1 : 0);
	const accuracyPercent = Math.round((correctAttempts / totalAttempts) * 100);
	const currentStreak = correct ? stats.currentStreak + 1 : 0;
	const bestStreak = Math.max(stats.bestStreak, currentStreak);

	const prevCategory = stats.byCategory[prompt.categoryKey] ?? { attempts: 0, correct: 0, accuracyPercent: 0 };
	const catAttempts = prevCategory.attempts + 1;
	const catCorrect = prevCategory.correct + (correct ? 1 : 0);

	const nextStats: EarTrainingStats = {
		totalAttempts,
		correctAttempts,
		accuracyPercent,
		currentStreak,
		bestStreak,
		byCategory: {
			...stats.byCategory,
			[prompt.categoryKey]: {
				attempts: catAttempts,
				correct: catCorrect,
				accuracyPercent: Math.round((catCorrect / catAttempts) * 100),
			},
		},
	};

	return {
		correct,
		selectedOptionId,
		correctOptionId: prompt.correctOptionId,
		categoryKey: prompt.categoryKey,
		stats: nextStats,
	};
}

export function toEarDrillAttempt(stats: EarTrainingStats, date?: string, notes?: string): EarDrillAttempt | null {
	if (stats.totalAttempts <= 0) {
		return null;
	}

	return {
		date: date ?? new Date().toISOString(),
		score: stats.correctAttempts,
		total: stats.totalAttempts,
		...(notes !== undefined ? { notes } : {}),
	};
}

function getAudioContextConstructor(): (new () => AudioContext) | null {
	const g = globalThis as unknown as {
		AudioContext?: new () => AudioContext;
		webkitAudioContext?: new () => AudioContext;
	};

	return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function scheduleChord(
	ctx: AudioContext,
	midiNotes: readonly number[],
	startTime: number,
	durationSec: number,
	peakGain: number,
): void {
	const perVoiceGain = peakGain / Math.max(1, midiNotes.length);

	for (const midi of midiNotes) {
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = "triangle";
		osc.frequency.setValueAtTime(midiToFrequencyHz(midi), startTime);

		gain.gain.setValueAtTime(0.0001, startTime);
		gain.gain.linearRampToValueAtTime(perVoiceGain, startTime + 0.025);
		gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

		osc.connect(gain);
		gain.connect(ctx.destination);
		osc.start(startTime);
		osc.stop(startTime + durationSec + 0.02);
	}
}

function createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
	const sampleRate = ctx.sampleRate;
	const length = Math.max(1, Math.floor(sampleRate * durationSec));
	const buffer = ctx.createBuffer(1, length, sampleRate);
	const output = buffer.getChannelData(0);

	// Paul Kellet's 7-stage pink noise approximation filter
	let b0 = 0;
	let b1 = 0;
	let b2 = 0;
	let b3 = 0;
	let b4 = 0;
	let b5 = 0;
	let b6 = 0;

	for (let i = 0; i < length; i += 1) {
		const white = Math.random() * 2 - 1;
		b0 = 0.99886 * b0 + white * 0.0555179;
		b1 = 0.99332 * b1 + white * 0.0750759;
		b2 = 0.969 * b2 + white * 0.153852;
		b3 = 0.8665 * b3 + white * 0.3104856;
		b4 = 0.55 * b4 + white * 0.5329522;
		b5 = -0.7616 * b5 - white * 0.016898;
		const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
		b6 = white * 0.115926;
		output[i] = Math.max(-0.9, Math.min(0.9, pink));
	}

	return buffer;
}

function createHarmonicChordBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
	const sampleRate = ctx.sampleRate;
	const length = Math.max(1, Math.floor(sampleRate * durationSec));
	const buffer = ctx.createBuffer(1, length, sampleRate);
	const output = buffer.getChannelData(0);
	const freqs = [146.83, 220, 293.66, 369.99, 440, 554.37, 659.25];

	for (let i = 0; i < length; i += 1) {
		const t = i / sampleRate;
		let sum = 0;

		for (let h = 0; h < freqs.length; h += 1) {
			const f = freqs[h] ?? 220;
			sum += Math.sin(2 * Math.PI * f * t) / (h + 1.5);
			sum += (0.25 * Math.sin(2 * Math.PI * f * 2 * t)) / (h + 2);
		}

		output[i] = Math.max(-0.85, Math.min(0.85, sum * 0.22));
	}

	return buffer;
}

export function playEarPromptAudio(prompt: EarPrompt, options?: { readonly eqFlatOnly?: boolean }): EarPlaybackResult {
	const AudioCtx = getAudioContextConstructor();
	if (AudioCtx === null) {
		return { played: false, reason: "audio-unavailable" };
	}

	try {
		const ctx = new AudioCtx();
		const now = ctx.currentTime + 0.03;

		if (prompt.mode === "eq-frequency") {
			const segDuration = 0.7;

			const sourceBuf =
				prompt.sourceType === "pink-noise"
					? createPinkNoiseBuffer(ctx, segDuration)
					: createHarmonicChordBuffer(ctx, segDuration);

			const playSegment = (startAt: number, applyEq: boolean): void => {
				const src = ctx.createBufferSource();
				src.buffer = sourceBuf;
				const env = ctx.createGain();
				env.gain.setValueAtTime(0.001, startAt);
				env.gain.linearRampToValueAtTime(0.28, startAt + 0.04);
				env.gain.setValueAtTime(0.28, startAt + segDuration - 0.06);
				env.gain.linearRampToValueAtTime(0.001, startAt + segDuration);

				if (applyEq) {
					const filter = ctx.createBiquadFilter();
					filter.type = "peaking";
					filter.frequency.setValueAtTime(prompt.targetFrequencyHz, startAt);
					filter.Q.setValueAtTime(prompt.qFactor, startAt);
					filter.gain.setValueAtTime(prompt.gainDb, startAt);
					src.connect(filter);
					filter.connect(env);
				} else {
					src.connect(env);
				}

				env.connect(ctx.destination);
				src.start(startAt);
				src.stop(startAt + segDuration + 0.02);
			};

			if (options?.eqFlatOnly === true) {
				playSegment(now, false);
			} else {
				playSegment(now, false);
				playSegment(now + segDuration + 0.14, true);
			}

			return { played: true };
		}

		let cursor = now;

		for (const chord of prompt.cadenceMidi) {
			scheduleChord(ctx, chord, cursor, 0.34, 0.24);
			cursor += 0.38;
		}

		cursor += 0.2;
		scheduleChord(ctx, prompt.targetMidi, cursor, 0.85, 0.3);

		return { played: true };
	} catch {
		return { played: false, reason: "playback-error" };
	}
}

export function snippetToEarDrill(snippet: ByEarSnippet): EarDrill {
	const score =
		snippet.status === "held"
			? snippet.snippetBars
			: Math.round((snippet.verifiedPercent / 100) * snippet.snippetBars);

	return {
		id: snippet.id,
		title: snippet.title,
		kind: "by-ear-snippet",
		key: snippet.key,
		...(snippet.sourceUrl !== undefined ? { sourceUrl: snippet.sourceUrl } : {}),
		snippetBars: snippet.snippetBars,
		history: [
			{
				date: snippet.updatedAt,
				score: Math.max(0, Math.min(snippet.snippetBars, score)),
				total: snippet.snippetBars,
				...(snippet.notes !== undefined ? { notes: snippet.notes } : {}),
			},
		],
		...(snippet.notes !== undefined ? { notes: snippet.notes } : {}),
		createdAt: snippet.createdAt,
		updatedAt: snippet.updatedAt,
	};
}

export function markSnippetHeld(snippet: ByEarSnippet, nowIso?: string): ByEarSnippet {
	return {
		...snippet,
		status: "held",
		verifiedPercent: 100,
		updatedAt: nowIso ?? new Date().toISOString(),
	};
}

export function createDefaultByEarSnippets(): readonly ByEarSnippet[] {
	const now = "2026-06-01T10:00:00.000Z";

	return [
		{
			id: "chega-de-saudade-bridge-4bar",
			title: "Chega de Saudade — Bridge turnaround",
			instrumentLabel: "Guitar",
			key: "D",
			snippetBars: 4,
			barRangeLabel: "Bars 13–16",
			status: "verifying",
			verifiedPercent: 80,
			notes: "Figured by ear · 80% verified",
			createdAt: now,
			updatedAt: now,
		},
		{
			id: "waltz-for-debby-intro-4bar",
			title: "Waltz for Debby — Intro 4 bars",
			instrumentLabel: "Piano",
			key: "F",
			snippetBars: 4,
			barRangeLabel: "Bars 1–4",
			status: "draft",
			verifiedPercent: 25,
			notes: "F major descending bass · Draft",
			createdAt: now,
			updatedAt: now,
		},
		{
			id: "aguas-de-marco-syncopation-4bar",
			title: "Águas de Março — Vocal syncopation 0:38",
			instrumentLabel: "Voice",
			key: "Bb",
			snippetBars: 4,
			barRangeLabel: "0:38 (4 bars)",
			status: "held",
			verifiedPercent: 100,
			notes: "Rhythmic dictation held",
			createdAt: now,
			updatedAt: now,
		},
	];
}

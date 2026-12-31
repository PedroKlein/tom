import type { PitchRange } from "../domain/index.ts";
import type { MusicI18nPreferences, ParsedChord } from "../i18n/index.ts";
import { formatChord, parseChord, parseNote } from "../i18n/index.ts";
import { formatMidiNoteName, midiToParsedNote, noteToPitchClass } from "./guitar.ts";

export interface VocalPitchDetection {
	readonly hz: number | null;
	readonly midi: number | null;
	readonly nearestMidi: number | null;
	readonly noteName: string | null;
	/** Signed deviation from nearest equal-temperament semitone in cents (-50..+50). */
	readonly cents: number;
	/** Detection confidence 0..1 (higher is cleaner). */
	readonly clarity: number;
}

export interface PitchDetectOptions {
	readonly minHz?: number;
	readonly maxHz?: number;
	readonly threshold?: number;
	readonly minRms?: number;
	readonly i18n?: MusicI18nPreferences;
	readonly preferFlats?: boolean;
}

export function hzToMidi(hz: number): number {
	return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi: number): number {
	return 440 * 2 ** ((midi - 69) / 12);
}

export function analyzePitchHz(
	hz: number,
	clarity: number,
	options?: { readonly i18n?: MusicI18nPreferences; readonly preferFlats?: boolean },
): VocalPitchDetection {
	if (!Number.isFinite(hz) || hz <= 0) {
		return {
			hz: null,
			midi: null,
			nearestMidi: null,
			noteName: null,
			cents: 0,
			clarity: 0,
		};
	}

	const exactMidi = hzToMidi(hz);
	const nearestMidi = Math.round(exactMidi);
	const cents = Math.round((exactMidi - nearestMidi) * 100);

	const noteName = formatMidiNoteName(nearestMidi, options?.i18n, {
		includeOctave: true,
		...(options?.preferFlats !== undefined ? { preferFlats: options.preferFlats } : {}),
	});

	return {
		hz,
		midi: exactMidi,
		nearestMidi,
		noteName,
		cents,
		clarity,
	};
}

/**
 * YIN fundamental-frequency estimator with cumulative mean normalized difference
 * and parabolic interpolation for sub-sample accuracy on vocal audio frames.
 */
export function detectPitchYin(
	buffer: Float32Array,
	sampleRate: number,
	options: PitchDetectOptions = {},
): VocalPitchDetection {
	const minHz = options.minHz ?? 65;
	const maxHz = options.maxHz ?? 1200;
	const threshold = options.threshold ?? 0.15;
	const minRms = options.minRms ?? 0.01;

	if (buffer.length < 64 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
		return analyzePitchHz(0, 0, options);
	}

	let sumSq = 0;

	for (const sample of buffer) {
		sumSq += sample * sample;
	}

	const rms = Math.sqrt(sumSq / buffer.length);

	if (rms < minRms) {
		return analyzePitchHz(0, 0, options);
	}

	const halfLen = Math.floor(buffer.length / 2);
	const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
	const maxTau = Math.min(halfLen - 1, Math.ceil(sampleRate / minHz));

	if (maxTau <= minTau) {
		return analyzePitchHz(0, 0, options);
	}

	const diff = new Float32Array(maxTau + 1);

	for (let tau = 1; tau <= maxTau; tau += 1) {
		let sum = 0;

		for (let i = 0; i < halfLen; i += 1) {
			const delta = (buffer[i] ?? 0) - (buffer[i + tau] ?? 0);
			sum += delta * delta;
		}

		diff[tau] = sum;
	}

	const cmnd = new Float32Array(maxTau + 1);
	cmnd[0] = 1;
	let runningSum = 0;

	for (let tau = 1; tau <= maxTau; tau += 1) {
		runningSum += diff[tau] ?? 0;
		cmnd[tau] = runningSum > 0 ? ((diff[tau] ?? 0) * tau) / runningSum : 1;
	}

	let bestTau = -1;

	for (let tau = minTau; tau <= maxTau; tau += 1) {
		if ((cmnd[tau] ?? 1) < threshold) {
			while (tau + 1 <= maxTau && (cmnd[tau + 1] ?? 1) < (cmnd[tau] ?? 1)) {
				tau += 1;
			}

			bestTau = tau;
			break;
		}
	}

	if (bestTau === -1) {
		let minVal = 1;

		for (let tau = minTau; tau <= maxTau; tau += 1) {
			const val = cmnd[tau] ?? 1;

			if (val < minVal) {
				minVal = val;
				bestTau = tau;
			}
		}

		if (minVal > 0.35 || bestTau === -1) {
			return analyzePitchHz(0, 0, options);
		}
	}

	let refinedTau = bestTau;

	if (bestTau > minTau && bestTau < maxTau) {
		const s0 = cmnd[bestTau - 1] ?? 0;
		const s1 = cmnd[bestTau] ?? 0;
		const s2 = cmnd[bestTau + 1] ?? 0;
		const denom = 2 * s1 - s2 - s0;

		if (Math.abs(denom) > 1e-9) {
			refinedTau = bestTau + (s2 - s0) / (2 * denom);
		}
	}

	const hz = sampleRate / refinedTau;
	const clarity = Math.max(0, Math.min(1, 1 - (cmnd[bestTau] ?? 1)));

	if (hz < minHz || hz > maxHz) {
		return analyzePitchHz(0, 0, options);
	}

	return analyzePitchHz(hz, clarity, options);
}

export function parsePitchNoteToMidi(raw: string): number | null {
	const parsed = parseNote(raw.trim());

	if (parsed?.octave === undefined) {
		return null;
	}

	const pc = noteToPitchClass(parsed);

	return (parsed.octave + 1) * 12 + pc;
}

export type ComfortRangeStatus = "comfortable" | "too-low" | "too-high" | "out-of-range";

export interface ComfortRangeEvaluation {
	readonly status: ComfortRangeStatus;
	readonly melodyLowMidi: number;
	readonly melodyHighMidi: number;
	readonly comfortLowMidi: number;
	readonly comfortHighMidi: number;
	readonly melodyRangeLabel: string;
	readonly comfortRangeLabel: string;
	readonly semitonesBelow: number;
	readonly semitonesAbove: number;
	readonly warning: string | null;
	readonly recommendedTransposeSemitones: number;
}

export function evaluateComfortRange(
	originalMelodyLowMidi: number,
	originalMelodyHighMidi: number,
	transposeSemitones: number,
	comfortRange?: PitchRange,
	i18n?: MusicI18nPreferences,
): ComfortRangeEvaluation {
	const comfortLowMidi = (comfortRange !== undefined ? parsePitchNoteToMidi(comfortRange.low) : null) ?? 43; // G2
	const comfortHighMidi = (comfortRange !== undefined ? parsePitchNoteToMidi(comfortRange.high) : null) ?? 64; // E4

	const melodyLowMidi = originalMelodyLowMidi + transposeSemitones;
	const melodyHighMidi = originalMelodyHighMidi + transposeSemitones;

	const semitonesBelow = Math.max(0, comfortLowMidi - melodyLowMidi);
	const semitonesAbove = Math.max(0, melodyHighMidi - comfortHighMidi);

	const melodyLowLabel = formatMidiNoteName(melodyLowMidi, i18n, { includeOctave: true, preferFlats: true });
	const melodyHighLabel = formatMidiNoteName(melodyHighMidi, i18n, { includeOctave: true, preferFlats: true });
	const comfortLowLabel = formatMidiNoteName(comfortLowMidi, i18n, { includeOctave: true, preferFlats: true });
	const comfortHighLabel = formatMidiNoteName(comfortHighMidi, i18n, { includeOctave: true, preferFlats: true });

	let status: ComfortRangeStatus = "comfortable";
	let warning: string | null = null;

	if (semitonesBelow > 0 && semitonesAbove > 0) {
		status = "out-of-range";
		warning = `Range ${melodyLowLabel}–${melodyHighLabel} exceeds comfort ${comfortLowLabel}–${comfortHighLabel}`;
	} else if (semitonesBelow > 0) {
		status = "too-low";
		warning = `${String(semitonesBelow)} st below comfort floor (${comfortLowLabel})`;
	} else if (semitonesAbove > 0) {
		status = "too-high";
		warning = `${String(semitonesAbove)} st above comfort ceiling (${comfortHighLabel})`;
	}

	const originalCenter = (originalMelodyLowMidi + originalMelodyHighMidi) / 2;
	const comfortCenter = (comfortLowMidi + comfortHighMidi) / 2;
	const recommendedTransposeSemitones = Math.max(-12, Math.min(12, Math.round(comfortCenter - originalCenter)));

	return {
		status,
		melodyLowMidi,
		melodyHighMidi,
		comfortLowMidi,
		comfortHighMidi,
		melodyRangeLabel: `${melodyLowLabel}–${melodyHighLabel}`,
		comfortRangeLabel: `${comfortLowLabel}–${comfortHighLabel}`,
		semitonesBelow,
		semitonesAbove,
		warning,
		recommendedTransposeSemitones,
	};
}

export function transposeChordSymbol(rawChord: string, semitones: number, i18n?: MusicI18nPreferences): string {
	const parsed = parseChord(rawChord);

	if (parsed === null) {
		return rawChord;
	}

	const preferFlats = semitones < 0 || parsed.root.accidental < 0;
	const shiftedRootPc = (((noteToPitchClass(parsed.root) + semitones) % 12) + 12) % 12;
	const shiftedRoot = midiToParsedNote(60 + shiftedRootPc, preferFlats);

	let shiftedBass = parsed.bass;

	if (parsed.bass !== undefined) {
		const shiftedBassPc = (((noteToPitchClass(parsed.bass) + semitones) % 12) + 12) % 12;
		const bassNote = midiToParsedNote(60 + shiftedBassPc, preferFlats);
		shiftedBass = { letter: bassNote.letter, accidental: bassNote.accidental };
	}

	const shiftedChord: ParsedChord = {
		...parsed,
		root: { letter: shiftedRoot.letter, accidental: shiftedRoot.accidental },
		...(shiftedBass !== undefined ? { bass: shiftedBass } : {}),
	};

	return formatChord(shiftedChord, {
		noteNaming: i18n?.noteNaming ?? "letter",
		style: i18n?.chordStyle ?? "international",
		accidentals: i18n?.accidentalStyle ?? "unicode",
	});
}

export function transposeChordLine(line: string, semitones: number, i18n?: MusicI18nPreferences): string {
	return line.replace(/\S+/gu, (token) => transposeChordSymbol(token, semitones, i18n));
}

export interface VocalLyricWord {
	readonly text: string;
	readonly startSec: number;
	readonly endSec: number;
}

export interface VocalLyricLine {
	readonly id: string;
	readonly startBar: number;
	readonly endBar: number;
	readonly startSec: number;
	readonly endSec: number;
	readonly chords: string;
	readonly text: string;
	readonly words: readonly VocalLyricWord[];
}

export interface VocalMelodyTarget {
	readonly startSec: number;
	readonly endSec: number;
	readonly midi: number;
	readonly syllable: string;
}

export interface VocalPitchContourPoint {
	readonly timeSec: number;
	readonly midi: number;
	readonly cents: number;
	readonly onTarget: boolean;
}

export interface PitchStreamSource {
	start(onFrame: (buffer: Float32Array, sampleRate: number) => void): Promise<void> | void;
	stop(): void;
}

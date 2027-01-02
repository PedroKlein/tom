import type { TranscribedNote } from "./score.ts";

export interface MusicSpan {
	readonly startSec: number;
	readonly endSec: number;
}

const SPAN_WINDOW_SEC = 2;
const SPAN_BELOW_LOUD_DB = 20;
const SPAN_FILL = 0.9;
const SPAN_LEAD_SEC = 0.3;
const SPAN_TAIL_SEC = 0.5;

function percentile(values: readonly number[], p: number): number {
	const sorted = [...values].sort((a, b) => a - b);

	return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

// Where the music plays: from the first to the last two-second window in which the mix stays within 20 dB of its loud
// level (its 90th percentile). Someone talking into the camera before the song, or the room after it, is quieter than
// the playing; measured on a solo guitar video with talking over its first 6 s, this starts 0.3 s before the first note.
export function musicSpan(levelDb: readonly number[], hopSec: number): MusicSpan | undefined {
	if (levelDb.length === 0) {
		return undefined;
	}

	const threshold = percentile(levelDb, 90) - SPAN_BELOW_LOUD_DB;
	const loud = levelDb.map((db) => (db > threshold ? 1 : 0));
	const run = Math.max(1, Math.round(SPAN_WINDOW_SEC / hopSec));
	const full: number[] = [];
	let inWindow = 0;

	loud.forEach((value, index) => {
		inWindow += value - (index >= run ? (loud[index - run] ?? 0) : 0);

		if (index >= run - 1 && inWindow >= SPAN_FILL * run) {
			full.push(index - run + 1);
		}
	});

	const first = full[0];
	const last = full.at(-1);

	return first === undefined || last === undefined
		? undefined
		: { startSec: Number((first * hopSec).toFixed(3)), endSec: Number(((last + run) * hopSec).toFixed(3)) };
}

export function insideSpan(notes: readonly TranscribedNote[], span: MusicSpan | undefined): TranscribedNote[] {
	if (span === undefined) {
		return [...notes];
	}

	return notes.filter(
		(note) => note.startSec >= span.startSec - SPAN_LEAD_SEC && note.startSec <= span.endSec + SPAN_TAIL_SEC,
	);
}

export function timesInsideSpan(times: readonly number[], span: MusicSpan | undefined): number[] {
	if (span === undefined) {
		return [...times];
	}

	return times.filter((time) => time >= span.startSec - SPAN_LEAD_SEC && time <= span.endSec + SPAN_TAIL_SEC);
}

// Krumhansl and Kessler's key profiles: how strongly each scale degree belongs to a major or a minor key.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88] as const;
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17] as const;
const SHARP_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
const MINOR_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "Bb", "B"] as const;
const HELD_CAP_SEC = 1;

function correlation(a: readonly number[], b: readonly number[]): number {
	const mean = (xs: readonly number[]): number => xs.reduce((sum, x) => sum + x, 0) / xs.length;
	const ma = mean(a);
	const mb = mean(b);
	let num = 0;
	let da = 0;
	let db = 0;

	a.forEach((x, i) => {
		const y = b[i] ?? 0;

		num += (x - ma) * (y - mb);
		da += (x - ma) ** 2;
		db += (y - mb) ** 2;
	});

	return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

export interface KeyEstimate {
	/** A chord-style key name: "Em", "Bb", "F#m". */
	readonly key: string;
	/** The profile correlation, 0 to 1; below about 0.6 the key is a guess. */
	readonly confidence: number;
}

// The key whose profile best matches how long each pitch class sounds (a held note counts up to a second).
export function estimateKey(notes: readonly TranscribedNote[]): KeyEstimate | undefined {
	const weight = Array.from({ length: 12 }, () => 0);

	for (const note of notes) {
		weight[note.midi % 12] = (weight[note.midi % 12] ?? 0) + Math.min(HELD_CAP_SEC, note.endSec - note.startSec);
	}

	if (weight.every((w) => w === 0)) {
		return undefined;
	}

	let best: KeyEstimate | undefined;

	for (let tonic = 0; tonic < 12; tonic += 1) {
		const rotated = weight.map((_, degree) => weight[(tonic + degree) % 12] ?? 0);

		for (const [profile, name] of [
			[MAJOR, SHARP_NAMES[tonic] ?? "C"],
			[MINOR, `${MINOR_NAMES[tonic] ?? "C"}m`],
		] as const) {
			const r = correlation(rotated, profile);

			if (best === undefined || r > best.confidence) {
				best = { key: name, confidence: Number(Math.max(0, r).toFixed(3)) };
			}
		}
	}

	return best;
}

export interface TuningEstimate {
	/** Open strings from the highest to the lowest, as alphaTex's \tuning writes them. */
	readonly tuning: string;
	/** true when the lowest notes told a dropped or lowered tuning; standard is always an assumption. */
	readonly heard: boolean;
}

const STANDARD = "E4 B3 G3 D3 A2 E2";
const DROP_D = "E4 B3 G3 D3 A2 D2";
const HALF_STEP_DOWN = "Eb4 Bb3 Gb3 Db3 Ab2 Eb2";
const LOW_E = 40;
const LOW_D = 38;
const LOW_EB = 39;
const MIN_LOW_NOTES = 3;
const MIN_LOW_SHARE = 0.02;

// The audio tells a guitar's tuning only through its lowest notes: a recurring D2 needs a dropped sixth string, an Eb2
// with no E2 the whole guitar a half step down. A retuned upper string plays no pitch standard tuning can't, so it
// stays unheard here (the Coach can see it in the video). Recordings with many notes below D2 aren't a guitar's range.
export function estimateTuning(notes: readonly TranscribedNote[]): TuningEstimate | undefined {
	if (notes.length === 0) {
		return undefined;
	}

	const count = (test: (midi: number) => boolean): number => notes.filter((note) => test(note.midi)).length;
	const enough = (n: number): boolean => n >= MIN_LOW_NOTES && n >= MIN_LOW_SHARE * notes.length;

	if (enough(count((midi) => midi < LOW_D))) {
		return undefined;
	}

	const d = count((midi) => midi === LOW_D);
	const eb = count((midi) => midi === LOW_EB);
	const e = count((midi) => midi === LOW_E);

	if (enough(d) && d >= eb) {
		return { tuning: DROP_D, heard: true };
	}

	if (enough(eb) && e < eb / 4) {
		return { tuning: HALF_STEP_DOWN, heard: true };
	}

	return { tuning: STANDARD, heard: false };
}

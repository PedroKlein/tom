export interface TranscribedNote {
	readonly startSec: number;
	readonly endSec: number;
	readonly midi: number;
	readonly velocity: number;
}

export interface BeatGrid {
	readonly beats: readonly number[];
	readonly downbeats: readonly number[];
}

export interface ScoreSyncPoint {
	readonly bar: number;
	readonly timeSec: number;
}

export interface TranscribedScore {
	readonly alphaTex: string;
	readonly bpm: number;
	readonly beatsPerBar: number;
	readonly barCount: number;
	readonly syncPoints: readonly ScoreSyncPoint[];
}

const SAME_ONSET_SEC = 0.05;
const GHOST_INTERVALS = new Set([12, 19, 24]);
const GHOST_VELOCITY_RATIO = 0.7;
const RETRIGGER_GAP_SEC = 0.08;
const RETRIGGER_VELOCITY_RATIO = 0.8;
const SLOTS_PER_BEAT = 4;
// A plucked note fades before the next one starts; a gap of a sixteenth or less reads as held, not as a rest.
const LEGATO_GAP_SLOTS = 1;
const MAX_CHORD_NOTES = 6;
const DEFAULT_BPM = 120;
const EARLY_FIRST_NOTE_BEATS = 1.5 / SLOTS_PER_BEAT;

// basic-pitch hears a plucked string's overtones (octave, twelfth, two octaves) as quieter notes struck with it, and a
// ringing note's decay as a fresh, softer attack. Both read as wrong notes on a chart, so they fold into the note heard.
export function cleanNotes(notes: readonly TranscribedNote[]): TranscribedNote[] {
	const sorted = [...notes].sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);

	const kept = sorted.filter(
		(note) =>
			!sorted.some(
				(other) =>
					other !== note &&
					Math.abs(other.startSec - note.startSec) <= SAME_ONSET_SEC &&
					GHOST_INTERVALS.has(note.midi - other.midi) &&
					note.velocity < other.velocity * GHOST_VELOCITY_RATIO,
			),
	);

	const merged: TranscribedNote[] = [];

	for (const note of kept) {
		const ringing = merged.findLast((prev) => prev.midi === note.midi);

		if (
			ringing !== undefined &&
			note.startSec - ringing.endSec <= RETRIGGER_GAP_SEC &&
			note.velocity < ringing.velocity * RETRIGGER_VELOCITY_RATIO
		) {
			merged[merged.indexOf(ringing)] = { ...ringing, endSec: Math.max(ringing.endSec, note.endSec) };
		} else {
			merged.push(note);
		}
	}

	return merged;
}

function median(values: readonly number[]): number | undefined {
	if (values.length === 0) {
		return undefined;
	}

	const sorted = [...values].sort((a, b) => a - b);

	return sorted[Math.floor(sorted.length / 2)];
}

function steadyBeats(startSec: number, bpm: number, untilSec: number): number[] {
	const step = 60 / bpm;
	const beats: number[] = [];

	for (let t = startSec; t <= untilSec + step; t += step) {
		beats.push(t);
	}

	return beats;
}

class Timeline {
	private readonly beats: readonly number[];

	constructor(beats: readonly number[]) {
		this.beats = beats;
	}

	private step(index: number): number {
		const last = this.beats.length - 1;
		const i = Math.max(0, Math.min(last - 1, index));

		return (this.beats[i + 1] ?? 0) - (this.beats[i] ?? 0);
	}

	beatAt(timeSec: number): number {
		const first = this.beats[0] ?? 0;
		const lastIndex = this.beats.length - 1;
		const last = this.beats[lastIndex] ?? first;

		if (timeSec <= first) {
			return (timeSec - first) / this.step(0);
		}

		if (timeSec >= last) {
			return lastIndex + (timeSec - last) / this.step(lastIndex - 1);
		}

		const next = this.beats.findIndex((beat) => beat > timeSec);
		const prev = this.beats[next - 1] ?? first;

		return next - 1 + (timeSec - prev) / this.step(next - 1);
	}

	timeAt(beat: number): number {
		const lastIndex = this.beats.length - 1;
		const index = Math.max(0, Math.min(lastIndex - 1, Math.floor(beat)));

		return (this.beats[index] ?? 0) + (beat - index) * this.step(index);
	}
}

function beatsPerBarOf(grid: BeatGrid): number {
	const counts: number[] = [];

	for (let i = 0; i + 1 < grid.downbeats.length; i += 1) {
		const from = grid.downbeats[i] ?? 0;
		const to = grid.downbeats[i + 1] ?? 0;

		counts.push(grid.beats.filter((beat) => beat >= from - SAME_ONSET_SEC && beat < to - SAME_ONSET_SEC).length);
	}

	return Math.max(2, Math.min(12, median(counts.filter((count) => count > 0)) ?? 4));
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

function pitchName(midi: number): string {
	return `${NAMES[midi % 12] ?? "C"}${String(Math.floor(midi / 12) - 1)}`;
}

const CHUNKS: readonly (readonly [number, string])[] = [
	[16, "1"],
	[12, "2{d}"],
	[8, "2"],
	[6, "4{d}"],
	[4, "4"],
	[3, "8{d}"],
	[2, "8"],
	[1, "16"],
];

function chunkOf(slots: number): readonly [number, string] {
	return CHUNKS.find(([size]) => size <= slots) ?? [1, "16"];
}

function rests(slots: number): string[] {
	const out: string[] = [];

	for (let left = slots; left > 0; ) {
		const [size, duration] = chunkOf(left);

		out.push(`r.${duration}`);
		left -= size;
	}

	return out;
}

function quoted(text: string): string {
	return `"${text.replace(/["\\]/g, "\\$&")}"`;
}

export interface ScoreOptions {
	readonly title: string;
	readonly bpm?: number | undefined;
	readonly program: number;
}

export function notesToScore(
	notes: readonly TranscribedNote[],
	grid: BeatGrid,
	options: ScoreOptions,
): TranscribedScore | undefined {
	const first = notes[0];

	if (first === undefined) {
		return undefined;
	}

	const untilSec = Math.max(...notes.map((note) => note.endSec));
	const stated = options.bpm;

	const beats =
		stated === undefined && grid.beats.length >= 4
			? grid.beats
			: steadyBeats(first.startSec, stated ?? DEFAULT_BPM, untilSec);

	const timeline = new Timeline(beats);
	const beatsPerBar = stated === undefined && grid.beats.length >= 4 ? beatsPerBarOf(grid) : 4;
	const downbeat = grid.downbeats[0];
	const anchor = stated === undefined && downbeat !== undefined ? Math.round(timeline.beatAt(downbeat)) : 0;
	// A first note up to a sixteenth before a downbeat is played on it, not a pickup bar of its own.
	const firstBar = Math.floor((timeline.beatAt(first.startSec) - anchor + EARLY_FIRST_NOTE_BEATS) / beatsPerBar);
	const origin = anchor + firstBar * beatsPerBar;
	const slotsPerBar = beatsPerBar * SLOTS_PER_BEAT;
	const slotOf = (timeSec: number): number => Math.round((timeline.beatAt(timeSec) - origin) * SLOTS_PER_BEAT);
	const onsets = new Map<number, { readonly midis: Map<number, number>; length: number }>();

	for (const note of notes) {
		const slot = Math.max(0, slotOf(note.startSec));
		const entry = onsets.get(slot) ?? { midis: new Map<number, number>(), length: 1 };

		entry.midis.set(note.midi, Math.max(entry.midis.get(note.midi) ?? 0, note.velocity));
		entry.length = Math.max(entry.length, slotOf(note.endSec) - slot);
		onsets.set(slot, entry);
	}

	const slots = [...onsets.keys()].sort((a, b) => a - b);
	const barCount = Math.floor((slots.at(-1) ?? 0) / slotsPerBar) + 1;
	const bars: string[] = [];

	for (let bar = 0; bar < barCount; bar += 1) {
		const start = bar * slotsPerBar;
		const end = start + slotsPerBar;
		const inBar = slots.filter((slot) => slot >= start && slot < end);
		const tokens: string[] = [];
		let cursor = start;

		inBar.forEach((slot, index) => {
			const entry = onsets.get(slot);

			if (entry === undefined) {
				return;
			}

			tokens.push(...rests(slot - cursor));

			const room = (inBar[index + 1] ?? end) - slot;
			const held = room - entry.length <= LEGATO_GAP_SLOTS ? room : Math.min(entry.length, room);
			const [size, duration] = chunkOf(Math.max(1, held));

			const pitches = [...entry.midis.entries()]
				.sort((a, b) => b[1] - a[1])
				.slice(0, MAX_CHORD_NOTES)
				.map(([midi]) => midi)
				.sort((a, b) => a - b)
				.map(pitchName);

			tokens.push(pitches.length === 1 ? `${pitches[0] ?? ""}.${duration}` : `(${pitches.join(" ")}).${duration}`);
			tokens.push(...rests(room - size));
			cursor = slot + room;
		});

		tokens.push(...rests(end - cursor));
		bars.push(tokens.join(" "));
	}

	const barSec = timeline.timeAt(origin + barCount * beatsPerBar) - timeline.timeAt(origin);
	const bpm = Math.max(20, Math.min(400, Math.round((60 * beatsPerBar * barCount) / Math.max(0.1, barSec))));

	const syncPoints = Array.from({ length: barCount }, (_, bar) => ({
		bar: bar + 1,
		timeSec: Math.max(0, Number(timeline.timeAt(origin + bar * beatsPerBar).toFixed(3))),
	}));

	const header = `\\title ${quoted(options.title)} \\tempo ${String(bpm)} \\ts ${String(beatsPerBar)} 4 \\instrument ${String(options.program)} \\staff {score} .`;

	return { alphaTex: `${header}\n${bars.join(" |\n")} |\n`, bpm, beatsPerBar, barCount, syncPoints };
}

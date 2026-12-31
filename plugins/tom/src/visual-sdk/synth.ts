import { type ChordQuality, type ParsedNote, type PitchLetter, parseChord, parseNote } from "../i18n/index.ts";
import type { PlayChordOptions, PlayNoteOptions } from "./protocol.ts";

const LETTER_SEMITONES: Readonly<Record<PitchLetter, number>> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

const SEMITONE_NAMES: readonly string[] = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

const CHORD_INTERVALS: Readonly<Record<ChordQuality, readonly number[]>> = {
	maj: [0, 4, 7],
	min: [0, 3, 7],
	dim: [0, 3, 6],
	dim7: [0, 3, 6, 9],
	m7b5: [0, 3, 6, 10],
	aug: [0, 4, 8],
	aug7: [0, 4, 8, 10],
	maj7: [0, 4, 7, 11],
	maj9: [0, 4, 7, 11, 14],
	mMaj7: [0, 3, 7, 11],
	"7": [0, 4, 7, 10],
	"9": [0, 4, 7, 10, 14],
	"11": [0, 4, 7, 10, 14, 17],
	"13": [0, 4, 7, 10, 14, 21],
	m7: [0, 3, 7, 10],
	m9: [0, 3, 7, 10, 14],
	m11: [0, 3, 7, 10, 14, 17],
	m13: [0, 3, 7, 10, 14, 21],
	"6": [0, 4, 7, 9],
	m6: [0, 3, 7, 9],
	"6/9": [0, 4, 7, 9, 14],
	sus4: [0, 5, 7],
	sus2: [0, 2, 7],
	"7sus4": [0, 5, 7, 10],
	add9: [0, 4, 7, 14],
	madd9: [0, 3, 7, 14],
	"5": [0, 7],
};

function parsedNoteToMidi(parsed: ParsedNote, defaultOctave = 4): number {
	const octave = parsed.octave ?? defaultOctave;
	const raw = (octave + 1) * 12 + LETTER_SEMITONES[parsed.letter] + parsed.accidental;

	return Math.max(0, Math.min(127, raw));
}

export function noteToMidi(note: string | number, defaultOctave = 4): number {
	if (typeof note === "number") {
		if (!Number.isFinite(note)) {
			throw new RangeError(`invalid MIDI note: ${String(note)}`);
		}

		return Math.max(0, Math.min(127, Math.round(note)));
	}

	const parsed = parseNote(note.trim());

	if (parsed === null) {
		throw new RangeError(`unable to parse note "${note}"`);
	}

	return parsedNoteToMidi(parsed, defaultOctave);
}

export function midiToHz(midi: number): number {
	return 440 * 2 ** ((midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
	const clamped = Math.max(0, Math.min(127, Math.round(midi)));
	const pitchClass = clamped % 12;
	const octave = Math.floor(clamped / 12) - 1;
	const name = SEMITONE_NAMES[pitchClass] ?? "C";

	return `${name}${String(octave)}`;
}

export function chordSymbolToMidiNotes(symbol: string, octave = 4): number[] {
	const parsed = parseChord(symbol.trim());

	if (parsed === null) {
		throw new RangeError(`unable to parse chord "${symbol}"`);
	}

	const rootMidi = parsedNoteToMidi(parsed.root, octave);
	const intervals = CHORD_INTERVALS[parsed.quality];
	const notes = intervals.map((semitones) => Math.max(0, Math.min(127, rootMidi + semitones)));

	if (parsed.bass !== undefined) {
		const bassMidi = parsedNoteToMidi(parsed.bass, Math.max(2, octave - 1));

		if (!notes.includes(bassMidi)) {
			notes.unshift(bassMidi);
		}
	}

	return notes;
}

export interface PlayedNoteRecord {
	readonly midi: number;
	readonly hz: number;
	readonly durationSec: number;
	readonly velocity: number;
}

export interface VisualSynthOptions {
	readonly audioContext?: AudioContext | null;
}

interface ActiveVoice {
	stop(): void;
}

export class VisualSynth {
	private audioContext: AudioContext | null;
	private readonly activeVoices = new Set<ActiveVoice>();
	private readonly history: PlayedNoteRecord[] = [];

	constructor(options: VisualSynthOptions = {}) {
		this.audioContext = options.audioContext ?? null;
	}

	private resolveAudioContext(): AudioContext | null {
		if (this.audioContext !== null) {
			return this.audioContext;
		}

		const Ctor = (globalThis as { AudioContext?: new () => AudioContext }).AudioContext;

		if (typeof Ctor !== "function") {
			return null;
		}

		try {
			this.audioContext = new Ctor();

			return this.audioContext;
		} catch {
			return null;
		}
	}

	async playNote(note: string | number, opts: PlayNoteOptions = {}): Promise<void> {
		const midi = noteToMidi(note);
		const hz = midiToHz(midi);
		const durationSec = Math.max(0.04, Math.min(12, opts.durationSec ?? 0.65));
		const velocity = Math.max(0.02, Math.min(1, opts.velocity ?? 0.72));
		const delaySec = Math.max(0, Math.min(5, opts.delaySec ?? 0));
		const waveform = opts.waveform ?? "triangle";

		this.history.push({ midi, hz, durationSec, velocity });

		const ctx = this.resolveAudioContext();

		if (ctx === null) {
			return;
		}

		try {
			if (ctx.state === "suspended" && typeof ctx.resume === "function") {
				await ctx.resume().catch(() => undefined);
			}

			const now = ctx.currentTime + delaySec;
			const osc = ctx.createOscillator();
			const overtone = ctx.createOscillator();
			const gain = ctx.createGain();

			osc.type = waveform;
			osc.frequency.setValueAtTime(hz, now);

			overtone.type = "sine";
			overtone.frequency.setValueAtTime(hz * 2, now);

			const overtoneGain = ctx.createGain();
			overtoneGain.gain.setValueAtTime(0.14, now);

			const peak = velocity * 0.22;
			gain.gain.setValueAtTime(0.0001, now);
			gain.gain.exponentialRampToValueAtTime(peak, now + 0.016);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

			osc.connect(gain);
			overtone.connect(overtoneGain);
			overtoneGain.connect(gain);
			gain.connect(ctx.destination);

			const voice: ActiveVoice = {
				stop: () => {
					try {
						osc.stop();
					} catch {
						// already stopped
					}

					try {
						overtone.stop();
					} catch {
						// already stopped
					}

					try {
						osc.disconnect();
						overtone.disconnect();
						overtoneGain.disconnect();
						gain.disconnect();
					} catch {
						// already disconnected
					}
				},
			};

			this.activeVoices.add(voice);

			osc.onended = () => {
				this.activeVoices.delete(voice);
				voice.stop();
			};

			osc.start(now);
			overtone.start(now);
			osc.stop(now + durationSec + 0.03);
			overtone.stop(now + durationSec + 0.03);
		} catch {
			// Headless or restricted AudioContext: fail silently after recording the note
		}
	}

	async playChord(notesOrSymbol: string | readonly (string | number)[], opts: PlayChordOptions = {}): Promise<void> {
		const octave = opts.octave ?? 4;

		const midiNotes =
			typeof notesOrSymbol === "string"
				? chordSymbolToMidiNotes(notesOrSymbol, octave)
				: notesOrSymbol.map((n) => noteToMidi(n, octave));

		const strumSec = Math.max(0, Math.min(0.2, opts.strumSec ?? 0.025));
		const durationSec = opts.durationSec ?? 1.1;
		const velocity = (opts.velocity ?? 0.72) / Math.max(1, Math.sqrt(midiNotes.length) * 0.75);

		await Promise.all(
			midiNotes.map(async (midi, idx) =>
				this.playNote(midi, {
					durationSec,
					velocity,
					delaySec: idx * strumSec,
					...(opts.waveform !== undefined ? { waveform: opts.waveform } : {}),
				}),
			),
		);
	}

	stopAll(): void {
		for (const voice of [...this.activeVoices]) {
			voice.stop();
			this.activeVoices.delete(voice);
		}
	}

	getHistory(): readonly PlayedNoteRecord[] {
		return [...this.history];
	}

	dispose(): void {
		this.stopAll();
	}
}

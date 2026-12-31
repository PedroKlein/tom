import type { TimeSignature } from "./types.ts";

export const STANDARD_GUITAR_TUNING: readonly string[] = ["E4", "B3", "G3", "D3", "A2", "E2"];

export interface AlphaTexNoteEvent {
	readonly startBeat: number;
	readonly durationBeats: number;
	readonly midi: readonly number[];
}

export interface ParsedAlphaTexBar {
	readonly events: readonly AlphaTexNoteEvent[];
	readonly totalBeats: number;
}

const PITCH_CLASS: Readonly<Record<string, number>> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const PITCH_RE = /^([a-g])(#|b)?(-?\d)$/i;
const TAB_RE = /^(\d+)\.(\d+)$/;

export function pitchNameToMidi(name: string): number | null {
	const match = PITCH_RE.exec(name.trim());

	if (match === null) {
		return null;
	}

	const base = PITCH_CLASS[(match[1] ?? "").toLowerCase()];

	if (base === undefined) {
		return null;
	}

	let accidental = 0;

	if (match[2] === "#") {
		accidental = 1;
	} else if (match[2] === "b") {
		accidental = -1;
	}

	return (Number(match[3]) + 1) * 12 + base + accidental;
}

function noteToMidi(token: string, tuningMidi: readonly number[], capo: number): number | null {
	const tab = TAB_RE.exec(token);

	if (tab !== null) {
		const open = tuningMidi[Number(tab[2]) - 1];

		return open === undefined ? null : open + capo + Number(tab[1]);
	}

	return pitchNameToMidi(token);
}

function splitDuration(token: string): { readonly body: string; readonly duration?: number } {
	const chord = /^(\(.*\))(?:\.(\d+))?$/.exec(token);

	if (chord !== null) {
		return { body: chord[1] ?? "", ...(chord[2] !== undefined ? { duration: Number(chord[2]) } : {}) };
	}

	const parts = token.split(".");

	if (TAB_RE.test(token) || parts.length === 1) {
		return { body: token };
	}

	if (parts.length === 3 || (parts.length === 2 && !/^\d+$/.test(parts[0] ?? ""))) {
		const duration = Number(parts.pop());

		return { body: parts.join("."), duration };
	}

	return { body: token };
}

function tokenize(source: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let depth = 0;

	for (const char of source.replace(/\{[^}]*\}/g, " ")) {
		if (char === "(") {
			depth += 1;
		} else if (char === ")") {
			depth -= 1;
		}

		if (/\s/.test(char) && depth === 0) {
			if (current.length > 0) {
				tokens.push(current);
			}

			current = "";
		} else {
			current += char;
		}
	}

	if (current.length > 0) {
		tokens.push(current);
	}

	return tokens;
}

export interface ParseAlphaTexBarOptions {
	readonly tuning?: readonly string[];
	readonly capo?: number;
}

export function parseAlphaTexBar(source: string, options: ParseAlphaTexBarOptions = {}): ParsedAlphaTexBar {
	const tuningMidi = (options.tuning ?? STANDARD_GUITAR_TUNING).map((name) => pitchNameToMidi(name) ?? 0);
	const capo = options.capo ?? 0;
	const events: AlphaTexNoteEvent[] = [];
	let groupDuration = 4;
	let cursor = 0;

	for (const token of tokenize(source.replaceAll("|", " "))) {
		const groupMatch = /^:(\d+)$/.exec(token);

		if (groupMatch !== null) {
			groupDuration = Number(groupMatch[1]);
			continue;
		}

		if (token.startsWith("\\")) {
			continue;
		}

		const { body, duration } = splitDuration(token);
		const durationBeats = 4 / (duration ?? groupDuration);
		const noteTokens = body.startsWith("(") ? body.slice(1, -1).trim().split(/\s+/) : [body];

		if (!(body === "r" || body === "-")) {
			const midi = noteTokens
				.map((note) => noteToMidi(note, tuningMidi, capo))
				.filter((value): value is number => value !== null);

			if (midi.length > 0) {
				events.push({ startBeat: cursor, durationBeats, midi });
			}
		}

		cursor += durationBeats;
	}

	return { events, totalBeats: cursor };
}

export function midiToHz(midi: number): number {
	return 440 * 2 ** ((midi - 69) / 12);
}

export interface SynthesizeBarsOptions extends ParseAlphaTexBarOptions {
	readonly bpm: number;
	readonly timeSignature: TimeSignature;
	readonly sampleRate: number;
	readonly durationSec: number;
}

export function synthesizeAlphaTexBars(bars: readonly string[], options: SynthesizeBarsOptions): Float64Array {
	const out = new Float64Array(Math.max(1, Math.round(options.durationSec * options.sampleRate)));
	const secPerBeat = (60 / options.bpm) * (4 / options.timeSignature.denominator);
	const barSec = secPerBeat * options.timeSignature.numerator;

	bars.forEach((bar, barIndex) => {
		for (const event of parseAlphaTexBar(bar, options).events) {
			const startSec = barIndex * barSec + event.startBeat * secPerBeat;
			const noteSec = Math.max(0.05, event.durationBeats * secPerBeat);

			for (const midi of event.midi) {
				addPluckedNote(out, options.sampleRate, startSec, noteSec, midiToHz(midi), 0.3 / event.midi.length);
			}
		}
	});

	return out;
}

export function addPluckedNote(
	out: Float64Array,
	sampleRate: number,
	startSec: number,
	durationSec: number,
	hz: number,
	amplitude: number,
): void {
	const start = Math.round(startSec * sampleRate);
	const length = Math.round(durationSec * sampleRate);
	const harmonics = [1, 0.5, 0.25, 0.12];

	for (let i = 0; i < length && start + i < out.length; i += 1) {
		const t = i / sampleRate;
		const env = Math.min(1, i / (0.004 * sampleRate)) * Math.exp(-3 * t);
		let sample = 0;

		harmonics.forEach((weight, h) => {
			sample += weight * Math.sin(2 * Math.PI * hz * (h + 1) * t);
		});

		out[start + i] = (out[start + i] ?? 0) + amplitude * env * sample;
	}
}

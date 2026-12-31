import type { RhythmPattern } from "../../domain/index.ts";
import type { ScoreNoteEvents } from "../../notation/index.ts";
import { stepsPerBeat } from "../../rhythm/index.ts";
import { VisualSynth } from "../../visual-sdk/synth.ts";

export interface Playback {
	readonly stop: () => void;
}

const BASS_MIDI = 43;
const HIT_MIDI = 79;

function schedule(steps: readonly { readonly atMs: number; readonly run: () => void }[], onEnd: () => void): Playback {
	const timers = steps.map(({ atMs, run }) => globalThis.setTimeout(run, atMs));
	const lastMs = steps.reduce((max, step) => Math.max(max, step.atMs), 0);
	const endTimer = globalThis.setTimeout(onEnd, lastMs + 400);

	return {
		stop: () => {
			for (const timer of [...timers, endTimer]) {
				globalThis.clearTimeout(timer);
			}
		},
	};
}

export function playScore(
	score: ScoreNoteEvents,
	options: { readonly bpm?: number; readonly onEnd: () => void },
): Playback {
	const synth = new VisualSynth();
	const scale = options.bpm !== undefined && options.bpm > 0 ? score.tempo / options.bpm : 1;

	const playing = schedule(
		score.events.map((event) => ({
			atMs: event.timeSec * scale * 1000,
			run: () => {
				void synth.playChord(
					event.notes.map((note) => note.midi),
					{ durationSec: Math.min(4, event.durationSec * scale), strumSec: 0.012 },
				);
			},
		})),
		options.onEnd,
	);

	return {
		stop: () => {
			playing.stop();
			synth.dispose();
		},
	};
}

export function playRhythm(
	pattern: RhythmPattern,
	options: {
		readonly bpm: number;
		readonly loops: number;
		readonly onStep: (step: number) => void;
		readonly onEnd: () => void;
	},
): Playback {
	const synth = new VisualSynth();
	const stepMs = 60_000 / options.bpm / stepsPerBeat(pattern.subdivision);
	const stepCount = Math.max(...pattern.lanes.map((lane) => lane.steps.length), 0);
	const steps: { atMs: number; run: () => void }[] = [];

	for (let loop = 0; loop < options.loops; loop += 1) {
		for (let step = 0; step < stepCount; step += 1) {
			steps.push({
				atMs: (loop * stepCount + step) * stepMs,
				run: () => {
					options.onStep(step);

					for (const lane of pattern.lanes) {
						const hit = lane.steps[step] ?? 0;

						if (hit > 0) {
							void synth.playNote(lane.role === "bass" ? BASS_MIDI : HIT_MIDI, {
								durationSec: 0.09,
								velocity: hit === 2 ? 0.95 : 0.5,
								waveform: lane.role === "bass" ? "sine" : "square",
							});
						}
					}
				},
			});
		}
	}

	const playing = schedule(steps, options.onEnd);

	return {
		stop: () => {
			playing.stop();
			synth.dispose();
		},
	};
}

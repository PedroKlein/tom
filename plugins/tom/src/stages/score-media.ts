import type { AudioLoopBounds, ExternalMediaHandler } from "../audio/index.ts";
import type { ScoreNoteEvents } from "../notation/index.ts";

export interface ScoreVoice {
	readonly playChord: (midi: readonly number[], durationSec: number) => void;
	readonly stopAll: () => void;
}

export interface ScoreSynthClock {
	readonly nowMs: () => number;
	readonly setTimer: (run: () => void, delayMs: number) => unknown;
	readonly clearTimer: (timer: unknown) => void;
}

export interface ScoreSynthMedia extends ExternalMediaHandler {
	readonly getCurrentTime: () => number;
	readonly setLoop: (bounds: AudioLoopBounds | null) => void;
	readonly dispose: () => void;
}

const TAIL_SEC = 0.4;

function defaultClock(): ScoreSynthClock {
	return {
		nowMs: () => globalThis.performance.now(),
		setTimer: (run, delayMs) => globalThis.setTimeout(run, delayMs),
		clearTimer: (timer) => {
			globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>);
		},
	};
}

export function scoreDurationSec(score: ScoreNoteEvents): number {
	return score.events.reduce((end, event) => Math.max(end, event.timeSec + event.durationSec), 0);
}

export function createScoreSynthMedia(
	score: ScoreNoteEvents,
	voice: ScoreVoice,
	options: {
		readonly clock?: ScoreSynthClock;
		readonly transpose?: () => number;
		readonly onEnd?: () => void;
	} = {},
): ScoreSynthMedia {
	const clock = options.clock ?? defaultClock();
	const transpose = options.transpose ?? (() => 0);
	const endSec = scoreDurationSec(score);
	let timers: unknown[] = [];
	let playing = false;
	let anchorSec = 0;
	let anchorMs = 0;
	let rate = 1;
	let duration = endSec;
	let loop: AudioLoopBounds | null = null;

	const position = (): number => {
		const sec = playing ? anchorSec + ((clock.nowMs() - anchorMs) / 1000) * rate : anchorSec;

		return Math.min(Math.max(duration, endSec), Math.max(0, sec));
	};

	const cancel = (): void => {
		for (const timer of timers) {
			clock.clearTimer(timer);
		}

		timers = [];
		voice.stopAll();
	};

	const schedule = (): void => {
		cancel();
		anchorMs = clock.nowMs();

		const looping = loop !== null && anchorSec < loop.endSec ? loop : null;
		const stopSec = looping?.endSec ?? endSec;

		for (const event of score.events) {
			if (event.timeSec < anchorSec || event.timeSec >= stopSec) {
				continue;
			}

			const shift = transpose();

			timers.push(
				clock.setTimer(
					() => {
						voice.playChord(
							event.notes.map((note) => note.midi + shift),
							event.durationSec / rate,
						);
					},
					((event.timeSec - anchorSec) / rate) * 1000,
				),
			);
		}

		timers.push(
			clock.setTimer(
				() => {
					if (looping !== null) {
						anchorSec = looping.startSec;
						schedule();

						return;
					}

					anchorSec = endSec;
					playing = false;
					timers = [];
					options.onEnd?.();
				},
				((stopSec - anchorSec + (looping === null ? TAIL_SEC : 0)) / rate) * 1000,
			),
		);
	};

	return {
		get backingTrackDuration() {
			return duration;
		},
		set backingTrackDuration(sec: number) {
			duration = sec;
		},
		get playbackRate() {
			return rate;
		},
		set playbackRate(next: number) {
			anchorSec = position();
			rate = next > 0 ? next : 1;

			if (playing) {
				schedule();
			}
		},
		masterVolume: 1,
		play: () => {
			if (anchorSec >= endSec) {
				anchorSec = 0;
			}

			playing = true;
			schedule();
		},
		pause: () => {
			anchorSec = position();
			playing = false;
			cancel();
		},
		seekTo: (sec: number) => {
			anchorSec = Math.max(0, sec);

			if (playing) {
				schedule();
			}
		},
		getCurrentTime: position,
		setLoop: (bounds) => {
			anchorSec = position();
			loop = bounds !== null && bounds.endSec > bounds.startSec ? bounds : null;

			if (playing) {
				schedule();
			}
		},
		dispose: () => {
			playing = false;
			cancel();
		},
	};
}

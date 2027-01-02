import type { AudioLoopBounds, ExternalMediaHandler, StemId } from "../audio/index.ts";

export interface MediaElementLike {
	currentTime: number;
	readonly duration: number;
	playbackRate: number;
	preservesPitch?: boolean;
	volume: number;
	muted: boolean;
	readonly paused: boolean;
	play(): Promise<void> | void;
	pause(): void;
}

export interface RecordingMedia extends ExternalMediaHandler {
	readonly getCurrentTime: () => number;
	readonly setGains: (gains: Readonly<Record<StemId, number>>) => void;
	readonly setLoop: (bounds: AudioLoopBounds | null) => void;
	readonly tick: () => void;
	readonly dispose: () => void;
}

const DRIFT_SEC = 0.12;

/**
 * Plays a learned recording through media elements: the stems (or the whole mix when there are none) as the sound, the
 * first of them the clock the others and the muted video follow. The video is never the clock: Chrome pauses a muted
 * video scrolled out of view. The browser's own time stretch keeps the pitch while slowing down (`preservesPitch`), so
 * Tom's transpose has no effect on a recording.
 */
export function createRecordingMedia(options: {
	readonly stems: ReadonlyMap<StemId, MediaElementLike>;
	readonly mix?: MediaElementLike;
	readonly video?: MediaElementLike;
}): RecordingMedia {
	const mix = options.mix === undefined ? [] : [options.mix];
	const sound = options.stems.size > 0 ? [...options.stems.values()] : mix;

	const all = options.video === undefined ? sound : [...sound, options.video];
	const clock = all[0];
	let master = 1;
	let gains: Readonly<Partial<Record<StemId, number>>> = {};
	let loop: AudioLoopBounds | null = null;
	let rate = 1;
	let playing = false;

	if (options.video !== undefined) {
		options.video.muted = true;
	}

	const applyVolumes = (): void => {
		for (const [id, element] of options.stems) {
			element.volume = Math.max(0, Math.min(1, (gains[id] ?? 1) * master));
		}

		if (options.stems.size === 0 && options.mix !== undefined) {
			options.mix.volume = master;
		}
	};

	const seekTo = (timeSec: number): void => {
		for (const element of all) {
			element.currentTime = Math.max(0, timeSec);
		}
	};

	const now = (): number => clock?.currentTime ?? 0;

	const start = (element: MediaElementLike): void => {
		void Promise.resolve(element.play()).catch(() => undefined);
	};

	return {
		get backingTrackDuration(): number {
			return clock !== undefined && Number.isFinite(clock.duration) ? clock.duration : 0;
		},
		set backingTrackDuration(_value: number) {
			// A recording's length is its own: StemMixer reads it from the clock's metadata.
		},
		get playbackRate(): number {
			return rate;
		},
		set playbackRate(value: number) {
			rate = value;

			for (const element of all) {
				element.preservesPitch = true;
				element.playbackRate = value;
			}
		},
		get masterVolume(): number {
			return master;
		},
		set masterVolume(value: number) {
			master = Math.max(0, Math.min(1, value));
			applyVolumes();
		},
		play: () => {
			playing = true;

			for (const element of all) {
				start(element);
			}
		},
		pause: () => {
			playing = false;

			for (const element of all) {
				element.pause();
			}
		},
		seekTo,
		getCurrentTime: now,
		setGains: (next) => {
			gains = next;
			applyVolumes();
		},
		setLoop: (bounds) => {
			loop = bounds !== null && bounds.endSec > bounds.startSec ? bounds : null;
		},
		tick: () => {
			const at = now();

			if (loop !== null && at >= loop.endSec) {
				seekTo(loop.startSec);

				return;
			}

			for (const element of all) {
				if (element === clock) {
					continue;
				}

				if (Math.abs(element.currentTime - at) > DRIFT_SEC) {
					element.currentTime = at;
				}

				if (playing && element.paused) {
					start(element);
				}
			}
		},
		dispose: () => {
			playing = false;

			for (const element of all) {
				element.pause();
			}
		},
	};
}

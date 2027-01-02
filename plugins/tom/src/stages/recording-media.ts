import type { AudioLoopBounds, ExternalMediaHandler, StemId } from "../audio/index.ts";

export interface MediaElementLike {
	currentTime: number;
	readonly duration: number;
	playbackRate: number;
	preservesPitch?: boolean;
	volume: number;
	muted: boolean;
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
 * Plays a learned recording through media elements: the stems (or the whole mix when there are none) as the sound,
 * and the video, muted, as the picture and the clock the tracks follow. The browser's own time stretch keeps the
 * pitch while slowing down (`preservesPitch`), so Tom's transpose has no effect on a recording.
 */
export function createRecordingMedia(options: {
	readonly stems: ReadonlyMap<StemId, MediaElementLike>;
	readonly mix?: MediaElementLike;
	readonly video?: MediaElementLike;
}): RecordingMedia {
	const mix = options.mix === undefined ? [] : [options.mix];
	const sound = options.stems.size > 0 ? [...options.stems.values()] : mix;

	const clock = options.video ?? sound[0];
	const all = options.video === undefined ? sound : [options.video, ...sound];
	let master = 1;
	let gains: Readonly<Partial<Record<StemId, number>>> = {};
	let loop: AudioLoopBounds | null = null;
	let rate = 1;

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
			for (const element of all) {
				void element.play();
			}
		},
		pause: () => {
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

			for (const element of sound) {
				if (element !== clock && Math.abs(element.currentTime - at) > DRIFT_SEC) {
					element.currentTime = at;
				}
			}
		},
		dispose: () => {
			for (const element of all) {
				element.pause();
			}
		},
	};
}

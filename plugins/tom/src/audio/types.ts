export const CANONICAL_STEMS = ["vocals", "drums", "bass", "guitar", "piano", "other"] as const;

export type StemId = (typeof CANONICAL_STEMS)[number];

export type VocalPreset = "mute" | "guide-25" | "full";

export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 1.5;
export const DEFAULT_PLAYBACK_RATE = 1.0;

export const MIN_TRANSPOSE_SEMITONES = -12;
export const MAX_TRANSPOSE_SEMITONES = 12;

export interface StemState {
	readonly id: StemId;
	readonly gain: number;
	readonly muted: boolean;
	readonly solo: boolean;
}

export interface TimeStretchParams {
	readonly rate: number;
	readonly semitones: number;
	readonly formantSafe: boolean;
}

export interface AudioLoopBounds {
	readonly startSec: number;
	readonly endSec: number;
}

export type TimeStretchBackend = "signalsmith-stretch" | "fallback";

export interface TimeStretchEngine {
	readonly backend: TimeStretchBackend;
	loadBuffer(stemId: StemId, channels: readonly Float32Array[], sampleRate: number): Promise<void>;
	setParams(params: TimeStretchParams): void;
	setStemGain(stemId: StemId, linearGain: number): void;
	start(atSec: number, loop?: AudioLoopBounds | null): void;
	stop(): void;
	seek(timeSec: number): void;
	getCurrentTime(): number;
	dispose(): void;
}

export interface ExternalMediaHandler {
	backingTrackDuration: number;
	playbackRate: number;
	masterVolume: number;
	play(): void;
	pause(): void;
	seekTo(timeSec: number): void;
	getCurrentTime?(): number;
}

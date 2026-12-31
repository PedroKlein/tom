import { clampPlaybackRate, clampStemGain, clampTransposeSemitones, createTimeStretchEngine } from "./stretch.ts";
import type {
	AudioLoopBounds,
	ExternalMediaHandler,
	StemId,
	StemState,
	TimeStretchBackend,
	TimeStretchEngine,
	VocalPreset,
} from "./types.ts";
import { CANONICAL_STEMS, DEFAULT_PLAYBACK_RATE } from "./types.ts";

export interface StemMixerSnapshot {
	readonly stems: readonly StemState[];
	readonly effectiveGains: Readonly<Record<StemId, number>>;
	readonly vocalPreset: VocalPreset | "custom";
	readonly playing: boolean;
	readonly currentTimeSec: number;
	readonly durationSec: number;
	readonly rate: number;
	readonly semitones: number;
	readonly formantSafe: boolean;
	readonly loopBounds: AudioLoopBounds | null;
	readonly backend: TimeStretchBackend;
}

export type StemMixerListener = (snapshot: StemMixerSnapshot) => void;

export interface StemMixerOptions {
	readonly engine?: TimeStretchEngine;
	readonly audioContext?: AudioContext | null;
	readonly durationSec?: number;
	readonly initialRate?: number;
	readonly initialSemitones?: number;
	readonly formantSafe?: boolean;
}

export class StemMixer {
	private readonly engine: TimeStretchEngine;
	private readonly stems = new Map<StemId, StemState>();
	private readonly listeners = new Set<StemMixerListener>();
	private externalMedia: ExternalMediaHandler | null = null;
	private playing = false;
	private durationSec: number;
	private rate: number;
	private semitones: number;
	private formantSafe: boolean;
	private loopBounds: AudioLoopBounds | null = null;

	constructor(options: StemMixerOptions = {}) {
		this.engine = options.engine ?? createTimeStretchEngine(options.audioContext);
		this.durationSec = Math.max(0, options.durationSec ?? 0);
		this.rate = clampPlaybackRate(options.initialRate ?? DEFAULT_PLAYBACK_RATE);
		this.semitones = clampTransposeSemitones(options.initialSemitones ?? 0);
		this.formantSafe = options.formantSafe ?? false;

		for (const id of CANONICAL_STEMS) {
			this.stems.set(id, { id, gain: 100, muted: false, solo: false });
		}

		this.engine.setParams({
			rate: this.rate,
			semitones: this.semitones,
			formantSafe: this.formantSafe,
		});

		this.syncStemGains();
	}

	private computeEffectiveGains(): Record<StemId, number> {
		let anySolo = false;

		for (const stem of this.stems.values()) {
			if (stem.solo) {
				anySolo = true;
				break;
			}
		}

		const gains = {} as Record<StemId, number>;

		for (const id of CANONICAL_STEMS) {
			const stem = this.stems.get(id);

			if (stem === undefined || stem.muted || (anySolo && !stem.solo)) {
				gains[id] = 0;
			} else {
				gains[id] = Math.round(stem.gain) / 100;
			}
		}

		return gains;
	}

	private syncStemGains(): void {
		const gains = this.computeEffectiveGains();

		for (const id of CANONICAL_STEMS) {
			this.engine.setStemGain(id, gains[id]);
		}
	}

	private detectVocalPreset(): VocalPreset | "custom" {
		const vocals = this.stems.get("vocals");
		if (vocals === undefined) {
			return "custom";
		}

		if (vocals.muted || vocals.gain === 0) {
			return "mute";
		}

		if (vocals.gain === 25) {
			return "guide-25";
		}

		if (vocals.gain === 100) {
			return "full";
		}

		return "custom";
	}

	private emit(): void {
		const snapshot = this.getSnapshot();

		for (const listener of this.listeners) {
			listener(snapshot);
		}
	}

	subscribe(listener: StemMixerListener): () => void {
		this.listeners.add(listener);

		return () => {
			this.listeners.delete(listener);
		};
	}

	getSnapshot(): StemMixerSnapshot {
		const stems: StemState[] = [];

		for (const id of CANONICAL_STEMS) {
			const stem = this.stems.get(id);

			if (stem !== undefined) {
				stems.push(stem);
			}
		}

		return {
			stems,
			effectiveGains: this.computeEffectiveGains(),
			vocalPreset: this.detectVocalPreset(),
			playing: this.playing,
			currentTimeSec: this.getCurrentTime(),
			durationSec: this.durationSec,
			rate: this.rate,
			semitones: this.semitones,
			formantSafe: this.formantSafe,
			loopBounds: this.loopBounds,
			backend: this.engine.backend,
		};
	}

	async loadStemBuffer(stemId: StemId, channels: readonly Float32Array[], sampleRate: number): Promise<void> {
		await this.engine.loadBuffer(stemId, channels, sampleRate);
		const length = channels[0]?.length ?? 0;

		if (sampleRate > 0 && length > 0) {
			const sec = length / sampleRate;

			if (sec > this.durationSec) {
				this.durationSec = sec;
			}
		}

		this.emit();
	}

	setStemGain(stemId: StemId, gainPercent: number): void {
		const current = this.stems.get(stemId);
		if (current === undefined) {
			return;
		}

		this.stems.set(stemId, { ...current, gain: clampStemGain(gainPercent) });
		this.syncStemGains();
		this.emit();
	}

	setMute(stemId: StemId, muted: boolean): void {
		const current = this.stems.get(stemId);
		if (current === undefined) {
			return;
		}

		this.stems.set(stemId, { ...current, muted });
		this.syncStemGains();
		this.emit();
	}

	toggleMute(stemId: StemId): void {
		const current = this.stems.get(stemId);
		if (current === undefined) {
			return;
		}

		this.setMute(stemId, !current.muted);
	}

	setSolo(stemId: StemId, solo: boolean): void {
		const current = this.stems.get(stemId);
		if (current === undefined) {
			return;
		}

		this.stems.set(stemId, { ...current, solo });
		this.syncStemGains();
		this.emit();
	}

	toggleSolo(stemId: StemId): void {
		const current = this.stems.get(stemId);
		if (current === undefined) {
			return;
		}

		this.setSolo(stemId, !current.solo);
	}

	applyVocalPreset(preset: VocalPreset): void {
		const current = this.stems.get("vocals");
		if (current === undefined) {
			return;
		}

		switch (preset) {
			case "mute":
				this.stems.set("vocals", { ...current, muted: true });
				break;
			case "guide-25":
				this.stems.set("vocals", { ...current, muted: false, gain: 25 });
				break;
			case "full":
				this.stems.set("vocals", { ...current, muted: false, gain: 100 });
				break;
		}

		this.syncStemGains();
		this.emit();
	}

	setPlaybackRate(rate: number): void {
		this.rate = clampPlaybackRate(rate);

		this.engine.setParams({
			rate: this.rate,
			semitones: this.semitones,
			formantSafe: this.formantSafe,
		});

		if (this.externalMedia !== null) {
			this.externalMedia.playbackRate = this.rate;
		}

		this.emit();
	}

	setTranspose(semitones: number): void {
		this.semitones = clampTransposeSemitones(semitones);

		this.engine.setParams({
			rate: this.rate,
			semitones: this.semitones,
			formantSafe: this.formantSafe,
		});

		this.emit();
	}

	setFormantSafe(enabled: boolean): void {
		this.formantSafe = enabled;

		this.engine.setParams({
			rate: this.rate,
			semitones: this.semitones,
			formantSafe: this.formantSafe,
		});

		this.emit();
	}

	setDuration(durationSec: number): void {
		this.durationSec = Math.max(0, durationSec);

		if (this.externalMedia !== null) {
			this.externalMedia.backingTrackDuration = this.durationSec;
		}

		this.emit();
	}

	setLoopBounds(bounds: AudioLoopBounds | null): void {
		this.loopBounds = bounds;

		if (this.playing) {
			this.engine.start(this.getCurrentTime(), this.loopBounds);
		}

		this.emit();
	}

	attachExternalMedia(handler: ExternalMediaHandler | null): void {
		this.externalMedia = handler;

		if (handler !== null) {
			handler.playbackRate = this.rate;

			if (this.durationSec > 0) {
				handler.backingTrackDuration = this.durationSec;
			}
		}
	}

	play(): void {
		if (this.playing) {
			return;
		}

		const pos = this.getCurrentTime();
		this.playing = true;
		this.engine.start(pos, this.loopBounds);

		if (this.externalMedia !== null) {
			this.externalMedia.playbackRate = this.rate;
			this.externalMedia.seekTo(pos);
			this.externalMedia.play();
		}

		this.emit();
	}

	pause(): void {
		if (!this.playing) {
			return;
		}

		this.playing = false;
		this.engine.stop();

		if (this.externalMedia !== null) {
			this.externalMedia.pause();
		}

		this.emit();
	}

	togglePlay(): void {
		if (this.playing) {
			this.pause();
		} else {
			this.play();
		}
	}

	seek(timeSec: number): void {
		const clamped = this.durationSec > 0 ? Math.min(this.durationSec, Math.max(0, timeSec)) : Math.max(0, timeSec);
		this.engine.seek(clamped);

		if (this.externalMedia !== null) {
			this.externalMedia.seekTo(clamped);
		}

		this.emit();
	}

	getCurrentTime(): number {
		if (this.externalMedia?.getCurrentTime !== undefined) {
			return this.externalMedia.getCurrentTime();
		}

		return this.engine.getCurrentTime();
	}

	dispose(): void {
		this.pause();
		this.engine.dispose();
		this.listeners.clear();
		this.externalMedia = null;
	}
}

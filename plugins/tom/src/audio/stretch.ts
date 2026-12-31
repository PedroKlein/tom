import type { AudioLoopBounds, StemId, TimeStretchBackend, TimeStretchEngine, TimeStretchParams } from "./types.ts";
import {
	CANONICAL_STEMS,
	DEFAULT_PLAYBACK_RATE,
	MAX_PLAYBACK_RATE,
	MAX_TRANSPOSE_SEMITONES,
	MIN_PLAYBACK_RATE,
	MIN_TRANSPOSE_SEMITONES,
} from "./types.ts";

interface SignalsmithScheduleOptions {
	output?: number;
	active?: boolean;
	input?: number;
	rate?: number;
	semitones?: number;
	tonalityHz?: number;
	formantSemitones?: number;
	formantCompensation?: boolean;
	formantBaseHz?: number;
	loopStart?: number;
	loopEnd?: number;
}

interface SignalsmithStretchNode extends AudioNode {
	readonly inputTime: number;
	start(when?: number, offset?: number, duration?: number, rate?: number, semitones?: number): void;
	stop(when?: number): void;
	schedule(options: SignalsmithScheduleOptions): void;
	addBuffers(buffers: Float32Array[]): Promise<number>;
	dropBuffers(toSeconds?: number): Promise<{ start: number; end: number } | undefined>;
	setUpdateInterval(seconds: number, callback?: (inputTime: number) => void): void;
	latency(): number;
}

type SignalsmithFactory = (
	audioContext: BaseAudioContext,
	channelOptions?: AudioWorkletNodeOptions,
) => Promise<SignalsmithStretchNode>;

async function loadSignalsmithStretch(): Promise<SignalsmithFactory> {
	const specifier = "signalsmith-stretch";
	const mod = (await import(specifier)) as { readonly default: SignalsmithFactory };

	return mod.default;
}

export function clampPlaybackRate(rate: number): number {
	if (!Number.isFinite(rate)) {
		return DEFAULT_PLAYBACK_RATE;
	}

	const clamped = Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate));

	return Math.round(clamped * 100) / 100;
}

export function clampTransposeSemitones(semitones: number): number {
	if (!Number.isFinite(semitones)) {
		return 0;
	}

	return Math.min(MAX_TRANSPOSE_SEMITONES, Math.max(MIN_TRANSPOSE_SEMITONES, Math.round(semitones)));
}

export function clampStemGain(gainPercent: number): number {
	if (!Number.isFinite(gainPercent)) {
		return 100;
	}

	return Math.min(100, Math.max(0, Math.round(gainPercent)));
}

export class FallbackTimeStretchEngine implements TimeStretchEngine {
	readonly backend: TimeStretchBackend = "fallback";
	private params: TimeStretchParams = { rate: DEFAULT_PLAYBACK_RATE, semitones: 0, formantSafe: false };
	private readonly stemGains = new Map<StemId, number>();
	private readonly stemDurations = new Map<StemId, number>();
	private playing = false;
	private anchorTimeSec = 0;
	private anchorWallMs = 0;
	private loop: AudioLoopBounds | null = null;

	constructor() {
		for (const stem of CANONICAL_STEMS) {
			this.stemGains.set(stem, 1);
		}
	}

	async loadBuffer(stemId: StemId, channels: readonly Float32Array[], sampleRate: number): Promise<void> {
		const length = channels[0]?.length ?? 0;
		const safeRate = sampleRate > 0 ? sampleRate : 44100;
		this.stemDurations.set(stemId, length / safeRate);
		await Promise.resolve();
	}

	setParams(params: TimeStretchParams): void {
		const now = this.getCurrentTime();

		this.params = {
			rate: clampPlaybackRate(params.rate),
			semitones: clampTransposeSemitones(params.semitones),
			formantSafe: params.formantSafe,
		};

		if (this.playing) {
			this.anchorTimeSec = now;
			this.anchorWallMs = Date.now();
		}
	}

	setStemGain(stemId: StemId, linearGain: number): void {
		this.stemGains.set(stemId, Math.min(1, Math.max(0, linearGain)));
	}

	start(atSec: number, loop: AudioLoopBounds | null = null): void {
		this.anchorTimeSec = Math.max(0, atSec);
		this.anchorWallMs = Date.now();
		this.loop = loop;
		this.playing = true;
	}

	stop(): void {
		if (!this.playing) {
			return;
		}

		this.anchorTimeSec = this.getCurrentTime();
		this.playing = false;
	}

	seek(timeSec: number): void {
		this.anchorTimeSec = Math.max(0, timeSec);
		this.anchorWallMs = Date.now();
	}

	getCurrentTime(): number {
		if (!this.playing) {
			return this.anchorTimeSec;
		}

		const elapsedSec = ((Date.now() - this.anchorWallMs) / 1000) * this.params.rate;
		let next = this.anchorTimeSec + elapsedSec;

		if (this.loop !== null && this.loop.endSec > this.loop.startSec && next >= this.loop.endSec) {
			const span = this.loop.endSec - this.loop.startSec;
			next = this.loop.startSec + ((next - this.loop.startSec) % span);
		}

		return next;
	}

	getStemGain(stemId: StemId): number {
		return this.stemGains.get(stemId) ?? 0;
	}

	getParams(): TimeStretchParams {
		return this.params;
	}

	dispose(): void {
		this.playing = false;
		this.stemDurations.clear();
	}
}

interface StemAudioChain {
	readonly stretch: SignalsmithStretchNode;
	readonly gainNode: GainNode;
}

export class SignalsmithStretchEngine implements TimeStretchEngine {
	readonly backend: TimeStretchBackend = "signalsmith-stretch";
	private readonly context: AudioContext;
	private readonly chains = new Map<StemId, StemAudioChain>();
	private params: TimeStretchParams = { rate: DEFAULT_PLAYBACK_RATE, semitones: 0, formantSafe: false };
	private readonly pendingGains = new Map<StemId, number>();
	private playing = false;
	private currentTimeSec = 0;
	private loop: AudioLoopBounds | null = null;
	private primaryStem: StemId | null = null;

	constructor(context: AudioContext) {
		this.context = context;

		for (const stem of CANONICAL_STEMS) {
			this.pendingGains.set(stem, 1);
		}
	}

	private async ensureChain(stemId: StemId): Promise<StemAudioChain> {
		const existing = this.chains.get(stemId);
		if (existing !== undefined) {
			return existing;
		}

		const createStretch = await loadSignalsmithStretch();
		const stretch = await createStretch(this.context);
		const gainNode = this.context.createGain();
		gainNode.gain.value = this.pendingGains.get(stemId) ?? 1;
		stretch.connect(gainNode);
		gainNode.connect(this.context.destination);

		const chain: StemAudioChain = { stretch, gainNode };
		this.chains.set(stemId, chain);
		this.primaryStem ??= stemId;

		return chain;
	}

	async loadBuffer(stemId: StemId, channels: readonly Float32Array[], _sampleRate: number): Promise<void> {
		const chain = await this.ensureChain(stemId);
		await chain.stretch.dropBuffers();
		await chain.stretch.addBuffers([...channels]);
	}

	setParams(params: TimeStretchParams): void {
		this.params = {
			rate: clampPlaybackRate(params.rate),
			semitones: clampTransposeSemitones(params.semitones),
			formantSafe: params.formantSafe,
		};

		for (const chain of this.chains.values()) {
			chain.stretch.schedule({
				rate: this.params.rate,
				semitones: this.params.semitones,
				formantCompensation: this.params.formantSafe,
			});
		}
	}

	setStemGain(stemId: StemId, linearGain: number): void {
		const clamped = Math.min(1, Math.max(0, linearGain));
		this.pendingGains.set(stemId, clamped);
		const chain = this.chains.get(stemId);

		if (chain !== undefined) {
			chain.gainNode.gain.setValueAtTime(clamped, this.context.currentTime);
		}
	}

	start(atSec: number, loop: AudioLoopBounds | null = null): void {
		this.currentTimeSec = Math.max(0, atSec);
		this.loop = loop;
		this.playing = true;

		if (this.context.state === "suspended") {
			void this.context.resume();
		}

		for (const chain of this.chains.values()) {
			chain.stretch.schedule({
				active: true,
				input: this.currentTimeSec,
				rate: this.params.rate,
				semitones: this.params.semitones,
				formantCompensation: this.params.formantSafe,
				...(this.loop !== null ? { loopStart: this.loop.startSec, loopEnd: this.loop.endSec } : {}),
			});
		}
	}

	stop(): void {
		this.currentTimeSec = this.getCurrentTime();
		this.playing = false;

		for (const chain of this.chains.values()) {
			chain.stretch.schedule({ active: false });
		}
	}

	seek(timeSec: number): void {
		this.currentTimeSec = Math.max(0, timeSec);

		for (const chain of this.chains.values()) {
			chain.stretch.schedule({
				active: this.playing,
				input: this.currentTimeSec,
				rate: this.params.rate,
				semitones: this.params.semitones,
				formantCompensation: this.params.formantSafe,
			});
		}
	}

	getCurrentTime(): number {
		if (this.primaryStem !== null) {
			const chain = this.chains.get(this.primaryStem);

			if (chain !== undefined && Number.isFinite(chain.stretch.inputTime)) {
				return chain.stretch.inputTime;
			}
		}

		return this.currentTimeSec;
	}

	dispose(): void {
		this.stop();

		for (const chain of this.chains.values()) {
			chain.stretch.disconnect();
			chain.gainNode.disconnect();
		}

		this.chains.clear();
	}
}

export function canUseAudioWorklet(context?: AudioContext | null): context is AudioContext {
	if (context === undefined || context === null) {
		return false;
	}

	const maybeWorklet = Reflect.get(context, "audioWorklet") as { readonly addModule?: unknown } | undefined;

	return typeof maybeWorklet?.addModule === "function";
}

export function createTimeStretchEngine(context?: AudioContext | null): TimeStretchEngine {
	if (canUseAudioWorklet(context)) {
		return new SignalsmithStretchEngine(context);
	}

	return new FallbackTimeStretchEngine();
}

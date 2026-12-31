import type { RhythmSubdivision } from "../domain/index.ts";
import { parseMeter, stepsPerBeat } from "./grid.ts";

export const METRONOME_MODES = ["standard", "gap-click", "off-beat", "polyrhythm"] as const;
export type MetronomeMode = (typeof METRONOME_MODES)[number];

export const OFF_BEAT_TARGETS = ["2-and-4", "sixteenth-e", "sixteenth-a", "sixteenth-e-a"] as const;
export type OffBeatTarget = (typeof OFF_BEAT_TARGETS)[number];

export const POLYRHYTHM_RATIOS = ["3:2", "4:3", "5:4"] as const;
export type PolyrhythmRatio = (typeof POLYRHYTHM_RATIOS)[number];

export type MetronomeVoice = "downbeat" | "beat" | "offbeat" | "poly-primary" | "poly-secondary";

export interface SmartMetronomeConfig {
	readonly bpm: number;
	readonly meter: string;
	readonly mode: MetronomeMode;
	readonly gapPlayBars: number;
	readonly gapMuteBars: number;
	readonly offBeatTarget: OffBeatTarget;
	readonly polyrhythmRatio: PolyrhythmRatio;
}

export interface MetronomeEvent {
	readonly timeMs: number;
	readonly bar: number;
	readonly beat: number;
	readonly voice: MetronomeVoice;
	readonly audible: boolean;
	readonly accent: boolean;
	readonly frequencyHz: number;
	readonly gain: number;
}

export function createDefaultMetronomeConfig(overrides?: Partial<SmartMetronomeConfig>): SmartMetronomeConfig {
	return {
		bpm: overrides?.bpm ?? 92,
		meter: overrides?.meter ?? "4/4",
		mode: overrides?.mode ?? "standard",
		gapPlayBars: overrides?.gapPlayBars ?? 3,
		gapMuteBars: overrides?.gapMuteBars ?? 1,
		offBeatTarget: overrides?.offBeatTarget ?? "2-and-4",
		polyrhythmRatio: overrides?.polyrhythmRatio ?? "3:2",
	};
}

export function parsePolyrhythmRatio(ratio: PolyrhythmRatio): { readonly primary: number; readonly secondary: number } {
	switch (ratio) {
		case "3:2":
			return { primary: 3, secondary: 2 };
		case "4:3":
			return { primary: 4, secondary: 3 };
		case "5:4":
			return { primary: 5, secondary: 4 };
	}
}

export function isGapBarSilent(barIndexZeroBased: number, gapPlayBars: number, gapMuteBars: number): boolean {
	const play = Math.max(1, Math.round(gapPlayBars));
	const mute = Math.max(0, Math.round(gapMuteBars));

	if (mute === 0) {
		return false;
	}

	const cycle = play + mute;

	return barIndexZeroBased % cycle >= play;
}

export function computeMetronomeEvents(config: SmartMetronomeConfig, barCount: number): readonly MetronomeEvent[] {
	const safeBars = Math.max(1, Math.round(barCount));
	const safeBpm = Math.max(20, Math.min(400, config.bpm));
	const { beatsPerBar } = parseMeter(config.meter);
	const beatMs = 60_000 / safeBpm;
	const barMs = beatsPerBar * beatMs;
	const events: MetronomeEvent[] = [];

	for (let b = 0; b < safeBars; b += 1) {
		const barNumber = b + 1;
		const barStartMs = b * barMs;

		if (config.mode === "standard" || config.mode === "gap-click") {
			const silent = config.mode === "gap-click" && isGapBarSilent(b, config.gapPlayBars, config.gapMuteBars);

			for (let beatIdx = 0; beatIdx < beatsPerBar; beatIdx += 1) {
				const isDownbeat = beatIdx === 0;

				events.push({
					timeMs: barStartMs + beatIdx * beatMs,
					bar: barNumber,
					beat: beatIdx + 1,
					voice: isDownbeat ? "downbeat" : "beat",
					audible: !silent,
					accent: isDownbeat,
					frequencyHz: isDownbeat ? 1040 : 740,
					gain: isDownbeat ? 0.22 : 0.14,
				});
			}
		} else if (config.mode === "off-beat") {
			if (config.offBeatTarget === "2-and-4") {
				for (let beatIdx = 0; beatIdx < beatsPerBar; beatIdx += 1) {
					if (beatIdx % 2 === 1) {
						events.push({
							timeMs: barStartMs + beatIdx * beatMs,
							bar: barNumber,
							beat: beatIdx + 1,
							voice: "offbeat",
							audible: true,
							accent: beatIdx === 1,
							frequencyHz: 920,
							gain: 0.18,
						});
					}
				}
			} else {
				let offsets: readonly number[];

				if (config.offBeatTarget === "sixteenth-e") {
					offsets = [0.25];
				} else if (config.offBeatTarget === "sixteenth-a") {
					offsets = [0.75];
				} else {
					offsets = [0.25, 0.75];
				}

				for (let beatIdx = 0; beatIdx < beatsPerBar; beatIdx += 1) {
					for (const frac of offsets) {
						events.push({
							timeMs: barStartMs + (beatIdx + frac) * beatMs,
							bar: barNumber,
							beat: beatIdx + 1 + frac,
							voice: "offbeat",
							audible: true,
							accent: frac === 0.75,
							frequencyHz: frac === 0.25 ? 880 : 1020,
							gain: 0.16,
						});
					}
				}
			}
		} else {
			const { primary, secondary } = parsePolyrhythmRatio(config.polyrhythmRatio);
			const barEvents: MetronomeEvent[] = [];

			for (let k = 0; k < primary; k += 1) {
				barEvents.push({
					timeMs: barStartMs + (k * barMs) / primary,
					bar: barNumber,
					beat: 1 + (k * beatsPerBar) / primary,
					voice: "poly-primary",
					audible: true,
					accent: k === 0,
					frequencyHz: k === 0 ? 1120 : 960,
					gain: k === 0 ? 0.22 : 0.16,
				});
			}

			for (let j = 0; j < secondary; j += 1) {
				barEvents.push({
					timeMs: barStartMs + (j * barMs) / secondary,
					bar: barNumber,
					beat: 1 + (j * beatsPerBar) / secondary,
					voice: "poly-secondary",
					audible: true,
					accent: j === 0,
					frequencyHz: j === 0 ? 640 : 540,
					gain: j === 0 ? 0.18 : 0.14,
				});
			}

			barEvents.sort((a, c) => {
				if (Math.abs(a.timeMs - c.timeMs) > 1e-6) {
					return a.timeMs - c.timeMs;
				}

				return a.voice === "poly-primary" ? -1 : 1;
			});

			events.push(...barEvents);
		}
	}

	return events;
}

export interface PlaybackTickInfo {
	readonly stepIndex: number;
	readonly bar: number;
	readonly silentBar: boolean;
	readonly cycleStartPerfMs: number;
}

export interface SmartMetronomePlayerOptions {
	readonly config: SmartMetronomeConfig;
	readonly subdivision: RhythmSubdivision;
	readonly gridBars: number;
	readonly onTick?: (info: PlaybackTickInfo) => void;
}

function scheduleAudioClick(ctx: AudioContext | null, event: MetronomeEvent, whenSec: number): void {
	if (ctx === null || !event.audible) {
		return;
	}

	try {
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		const startSec = Math.max(ctx.currentTime, whenSec);

		osc.type = event.voice === "poly-secondary" ? "sine" : "triangle";
		osc.frequency.setValueAtTime(event.frequencyHz, startSec);
		gain.gain.setValueAtTime(event.gain, startSec);
		gain.gain.exponentialRampToValueAtTime(0.001, startSec + 0.045);

		osc.connect(gain);
		gain.connect(ctx.destination);
		osc.start(startSec);
		osc.stop(startSec + 0.05);
	} catch {
		// Headless environments may block Web Audio; scheduler state still runs cleanly.
	}
}

export class SmartMetronomePlayer {
	private config: SmartMetronomeConfig;
	private subdivision: RhythmSubdivision;
	private gridBars: number;
	private readonly onTick?: (info: PlaybackTickInfo) => void;

	private audioCtx: AudioContext | null = null;
	private timer: ReturnType<typeof globalThis.setInterval> | null = null;
	private running = false;
	private startPerfMs = 0;
	private lastStepEmitted = -1;
	private scheduledUpToMs = -1;

	constructor(options: SmartMetronomePlayerOptions) {
		this.config = options.config;
		this.subdivision = options.subdivision;
		this.gridBars = Math.max(1, options.gridBars);
		this.onTick = options.onTick;
	}

	get isRunning(): boolean {
		return this.running;
	}

	getStartPerfMs(): number {
		return this.startPerfMs;
	}

	update(next: {
		readonly config?: SmartMetronomeConfig;
		readonly subdivision?: RhythmSubdivision;
		readonly gridBars?: number;
	}): void {
		if (next.config !== undefined) {
			this.config = next.config;
		}

		if (next.subdivision !== undefined) {
			this.subdivision = next.subdivision;
		}

		if (next.gridBars !== undefined) {
			this.gridBars = Math.max(1, next.gridBars);
		}
	}

	start(): number {
		if (this.running) {
			return this.startPerfMs;
		}

		if (this.audioCtx === null && typeof AudioContext !== "undefined") {
			try {
				this.audioCtx = new AudioContext();
			} catch {
				this.audioCtx = null;
			}
		}

		this.running = true;
		this.startPerfMs = performance.now();
		this.lastStepEmitted = -1;
		this.scheduledUpToMs = -1;

		this.poll();

		this.timer = globalThis.setInterval(() => {
			this.poll();
		}, 25);

		return this.startPerfMs;
	}

	stop(): void {
		this.running = false;

		if (this.timer !== null) {
			globalThis.clearInterval(this.timer);
			this.timer = null;
		}
	}

	dispose(): void {
		this.stop();

		if (this.audioCtx !== null) {
			void this.audioCtx.close();
			this.audioCtx = null;
		}
	}

	private poll(): void {
		if (!this.running) {
			return;
		}

		const nowMs = performance.now();
		const elapsedMs = Math.max(0, nowMs - this.startPerfMs);
		const { beatsPerBar } = parseMeter(this.config.meter);
		const beatMs = 60_000 / Math.max(20, Math.min(400, this.config.bpm));
		const barMs = beatsPerBar * beatMs;
		const spb = stepsPerBeat(this.subdivision);
		const stepMs = beatMs / spb;
		const totalGridSteps = beatsPerBar * spb * this.gridBars;

		const absoluteStep = Math.floor(elapsedMs / stepMs);

		if (absoluteStep !== this.lastStepEmitted) {
			this.lastStepEmitted = absoluteStep;
			const stepInGrid = absoluteStep % totalGridSteps;
			const absoluteBar = Math.floor(elapsedMs / barMs);

			const silentBar =
				this.config.mode === "gap-click" &&
				isGapBarSilent(absoluteBar, this.config.gapPlayBars, this.config.gapMuteBars);

			this.onTick?.({
				stepIndex: stepInGrid,
				bar: (absoluteBar % this.gridBars) + 1,
				silentBar,
				cycleStartPerfMs: this.startPerfMs,
			});
		}

		const lookaheadMs = 100;
		const windowEndMs = elapsedMs + lookaheadMs;
		const startBar = Math.floor(Math.max(0, this.scheduledUpToMs) / barMs);
		const endBar = Math.floor(windowEndMs / barMs);

		const gapCycleBars =
			this.config.mode === "gap-click" ? Math.max(1, this.config.gapPlayBars + this.config.gapMuteBars) : 1;

		for (let b = startBar; b <= endBar; b += 1) {
			const cycleOffsetBar = b % gapCycleBars;

			const cycleEvents = computeMetronomeEvents(this.config, gapCycleBars).filter(
				(event) => event.bar === cycleOffsetBar + 1,
			);

			const baseOffsetMs = (b - cycleOffsetBar) * barMs;

			for (const event of cycleEvents) {
				const absEventMs = baseOffsetMs + event.timeMs;

				if (absEventMs > this.scheduledUpToMs && absEventMs <= windowEndMs) {
					const delaySec = Math.max(0, (absEventMs - elapsedMs) / 1000);

					if (this.audioCtx !== null) {
						scheduleAudioClick(this.audioCtx, event, this.audioCtx.currentTime + delaySec);
					}
				}
			}
		}

		this.scheduledUpToMs = Math.max(this.scheduledUpToMs, windowEndMs);
	}
}

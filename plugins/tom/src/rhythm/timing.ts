export type TimingZone = "pocket" | "slight-rush" | "slight-drag" | "rush" | "drag";

export type TimingInputSource = "keyboard" | "midi" | "mic";

export interface TimingTarget {
	readonly timeMs: number;
	readonly stepIndex: number;
	readonly bar: number;
	readonly beat: number;
	readonly label: string;
	readonly laneLabel?: string;
}

export interface TimingEvaluationOptions {
	readonly pocketWindowMs?: number;
	readonly slightWindowMs?: number;
	readonly maxMatchWindowMs?: number;
	readonly cycleDurationMs?: number;
}

export interface TimingHit {
	readonly id: number;
	readonly onsetTimeMs: number;
	readonly target: TimingTarget;
	readonly deltaMs: number;
	readonly zone: TimingZone;
	readonly source: TimingInputSource;
}

export interface TakeOffsetPoint {
	readonly takeNumber: number;
	readonly meanAbsOffsetMs: number;
	readonly meanSignedOffsetMs: number;
	readonly pocketPercent: number;
	readonly hitCount: number;
}

export interface TimingStats {
	readonly hitCount: number;
	readonly meanOffsetMs: number;
	readonly stdDevMs: number;
	readonly pocketPercent: number;
	readonly lastHit: TimingHit | null;
	readonly recentHits: readonly TimingHit[];
	readonly takeCurve: readonly TakeOffsetPoint[];
}

export interface AudioOnsetOptions {
	readonly rmsThreshold?: number;
	readonly fluxRatio?: number;
}

export interface AudioOnsetResult {
	readonly detected: boolean;
	readonly rms: number;
	readonly flux: number;
}

export const DEFAULT_POCKET_WINDOW_MS = 15;
export const DEFAULT_SLIGHT_WINDOW_MS = 35;
export const DEFAULT_MAX_MATCH_WINDOW_MS = 200;
export const MAX_TAKE_CURVE_POINTS = 12;

function roundOneDecimal(value: number): number {
	return Math.round(value * 10) / 10;
}

export function classifyTimingOffset(
	deltaMs: number,
	pocketWindowMs = DEFAULT_POCKET_WINDOW_MS,
	slightWindowMs = DEFAULT_SLIGHT_WINDOW_MS,
): TimingZone {
	const abs = Math.abs(deltaMs);

	if (abs <= pocketWindowMs) {
		return "pocket";
	}

	if (abs <= slightWindowMs) {
		return deltaMs < 0 ? "slight-rush" : "slight-drag";
	}

	return deltaMs < 0 ? "rush" : "drag";
}

export function formatTimingOffset(deltaMs: number): string {
	const rounded = Math.round(deltaMs);

	if (rounded > 0) {
		return `+${String(rounded)} ms`;
	}

	return `${String(rounded)} ms`;
}

export function describeTimingZone(zone: TimingZone): string {
	switch (zone) {
		case "pocket":
			return "In the pocket";
		case "slight-rush":
			return "Slight rush";
		case "slight-drag":
			return "Slight drag";
		case "rush":
			return "Rushing";
		case "drag":
			return "Dragging";
	}
}

export function shortTimingZoneLabel(zone: TimingZone): string {
	switch (zone) {
		case "pocket":
			return "pocket";
		case "slight-rush":
		case "rush":
			return "rush";
		case "slight-drag":
		case "drag":
			return "drag";
	}
}

function signedCircularDelta(onsetInCycleMs: number, targetTimeMs: number, cycleDurationMs?: number): number {
	const raw = onsetInCycleMs - targetTimeMs;

	if (cycleDurationMs === undefined || cycleDurationMs <= 0) {
		return raw;
	}

	const half = cycleDurationMs / 2;

	if (raw > half) {
		return raw - cycleDurationMs;
	}

	if (raw < -half) {
		return raw + cycleDurationMs;
	}

	return raw;
}

export function evaluateOnset(
	onsetTimeMs: number,
	targets: readonly TimingTarget[],
	source: TimingInputSource,
	hitId: number,
	options?: TimingEvaluationOptions,
): TimingHit | null {
	if (targets.length === 0) {
		return null;
	}

	const pocketWindowMs = options?.pocketWindowMs ?? DEFAULT_POCKET_WINDOW_MS;
	const slightWindowMs = options?.slightWindowMs ?? DEFAULT_SLIGHT_WINDOW_MS;
	const maxMatchWindowMs = options?.maxMatchWindowMs ?? DEFAULT_MAX_MATCH_WINDOW_MS;
	const cycleDurationMs = options?.cycleDurationMs;

	const normalizedOnset =
		cycleDurationMs !== undefined && cycleDurationMs > 0
			? ((onsetTimeMs % cycleDurationMs) + cycleDurationMs) % cycleDurationMs
			: onsetTimeMs;

	let bestTarget: TimingTarget | null = null;
	let bestDelta = Number.POSITIVE_INFINITY;

	for (const target of targets) {
		const delta = signedCircularDelta(normalizedOnset, target.timeMs, cycleDurationMs);

		if (Math.abs(delta) < Math.abs(bestDelta)) {
			bestDelta = delta;
			bestTarget = target;
		}
	}

	if (bestTarget === null || Math.abs(bestDelta) > maxMatchWindowMs) {
		return null;
	}

	const deltaMs = roundOneDecimal(bestDelta);

	return {
		id: hitId,
		onsetTimeMs,
		target: bestTarget,
		deltaMs,
		zone: classifyTimingOffset(deltaMs, pocketWindowMs, slightWindowMs),
		source,
	};
}

export function computeTimingStats(hits: readonly TimingHit[], takeCurve: readonly TakeOffsetPoint[]): TimingStats {
	const hitCount = hits.length;

	if (hitCount === 0) {
		return {
			hitCount: 0,
			meanOffsetMs: 0,
			stdDevMs: 0,
			pocketPercent: 0,
			lastHit: null,
			recentHits: [],
			takeCurve: takeCurve.slice(-MAX_TAKE_CURVE_POINTS),
		};
	}

	let sum = 0;
	let pocketCount = 0;

	for (const hit of hits) {
		sum += hit.deltaMs;

		if (hit.zone === "pocket") {
			pocketCount += 1;
		}
	}

	const mean = sum / hitCount;
	let varianceSum = 0;

	for (const hit of hits) {
		const diff = hit.deltaMs - mean;
		varianceSum += diff * diff;
	}

	const stdDev = Math.sqrt(varianceSum / hitCount);

	return {
		hitCount,
		meanOffsetMs: roundOneDecimal(mean),
		stdDevMs: roundOneDecimal(stdDev),
		pocketPercent: Math.round((pocketCount / hitCount) * 100),
		lastHit: hits[hits.length - 1] ?? null,
		recentHits: hits.slice(-16),
		takeCurve: takeCurve.slice(-MAX_TAKE_CURVE_POINTS),
	};
}

export function detectAudioOnset(
	samples: Float32Array,
	prevRms: number,
	options?: AudioOnsetOptions,
): AudioOnsetResult {
	const rmsThreshold = options?.rmsThreshold ?? 0.04;
	const fluxRatio = options?.fluxRatio ?? 1.8;

	if (samples.length === 0) {
		return { detected: false, rms: 0, flux: 0 };
	}

	let sumSq = 0;

	for (const sample of samples) {
		sumSq += sample * sample;
	}

	const rms = Math.sqrt(sumSq / samples.length);
	const flux = Math.max(0, rms - prevRms);
	const detected = rms >= rmsThreshold && rms >= Math.max(prevRms, 1e-6) * fluxRatio;

	return { detected, rms, flux };
}

export function parseMidiNoteOn(data: Uint8Array): { readonly note: number; readonly velocity: number } | null {
	if (data.length < 3) {
		return null;
	}

	const status = data[0] ?? 0;
	const note = data[1] ?? 0;
	const velocity = data[2] ?? 0;

	if ((status & 0xf0) === 0x90 && velocity > 0) {
		return { note, velocity };
	}

	return null;
}

export class TimingTracker {
	private hits: TimingHit[] = [];
	private takeCurve: TakeOffsetPoint[] = [];
	private nextHitId = 1;
	private nextTakeNumber = 1;
	private readonly maxStoredHits: number;

	constructor(initialTakes?: readonly TakeOffsetPoint[], maxStoredHits = 64) {
		this.maxStoredHits = Math.max(16, maxStoredHits);

		if (initialTakes !== undefined && initialTakes.length > 0) {
			this.takeCurve = initialTakes.slice(-MAX_TAKE_CURVE_POINTS);
			const last = this.takeCurve[this.takeCurve.length - 1];
			this.nextTakeNumber = (last?.takeNumber ?? 0) + 1;
		}
	}

	recordOnset(
		onsetTimeMs: number,
		targets: readonly TimingTarget[],
		source: TimingInputSource,
		options?: TimingEvaluationOptions,
	): TimingHit | null {
		const hit = evaluateOnset(onsetTimeMs, targets, source, this.nextHitId, options);

		if (hit === null) {
			return null;
		}

		this.nextHitId += 1;
		this.hits.push(hit);

		if (this.hits.length > this.maxStoredHits) {
			this.hits = this.hits.slice(-this.maxStoredHits);
		}

		return hit;
	}

	commitTake(): TakeOffsetPoint | null {
		if (this.hits.length === 0) {
			return null;
		}

		let absSum = 0;
		let signedSum = 0;
		let pocketCount = 0;

		for (const hit of this.hits) {
			absSum += Math.abs(hit.deltaMs);
			signedSum += hit.deltaMs;

			if (hit.zone === "pocket") {
				pocketCount += 1;
			}
		}

		const point: TakeOffsetPoint = {
			takeNumber: this.nextTakeNumber,
			meanAbsOffsetMs: roundOneDecimal(absSum / this.hits.length),
			meanSignedOffsetMs: roundOneDecimal(signedSum / this.hits.length),
			pocketPercent: Math.round((pocketCount / this.hits.length) * 100),
			hitCount: this.hits.length,
		};

		this.nextTakeNumber += 1;
		this.takeCurve = [...this.takeCurve, point].slice(-MAX_TAKE_CURVE_POINTS);

		return point;
	}

	resetCurrentTake(): void {
		this.hits = [];
	}

	resetAll(): void {
		this.hits = [];
		this.takeCurve = [];
		this.nextHitId = 1;
		this.nextTakeNumber = 1;
	}

	getStats(): TimingStats {
		return computeTimingStats(this.hits, this.takeCurve);
	}
}

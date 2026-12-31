import type { ScoreSyncPoint } from "../domain/index.ts";

interface ResolvedSyncPoint {
	readonly positionBeats: number;
	readonly timeSec: number;
}

function toPositionBeats(bar: number, beat: number, beatsPerBar: number): number {
	const safeBar = Math.max(1, bar);
	const safeBeat = Math.max(1, beat);

	return (safeBar - 1) * beatsPerBar + (safeBeat - 1);
}

function secondsPerBeat(tempoBpm: number): number {
	const safeTempo = tempoBpm > 0 ? tempoBpm : 120;

	return 60 / safeTempo;
}

function normalizeSyncPoints(syncPoints: readonly ScoreSyncPoint[], beatsPerBar: number): readonly ResolvedSyncPoint[] {
	const points: ResolvedSyncPoint[] = syncPoints.map((point) => ({
		positionBeats: toPositionBeats(point.bar, point.beat ?? 1, beatsPerBar),
		timeSec: Math.max(0, point.timeSec),
	}));

	points.sort((a, b) => a.positionBeats - b.positionBeats);

	const deduped: ResolvedSyncPoint[] = [];

	for (const point of points) {
		const last = deduped.at(-1);

		if (last !== undefined && Math.abs(last.positionBeats - point.positionBeats) < 1e-6) {
			deduped[deduped.length - 1] = point;
		} else {
			deduped.push(point);
		}
	}

	return deduped;
}

export function barBeatToTimeSec(
	bar: number,
	beat = 1,
	syncPoints: readonly ScoreSyncPoint[] = [],
	tempoBpm = 120,
	beatsPerBar = 4,
): number {
	const safeBeatsPerBar = Math.max(1, beatsPerBar);
	const targetBeats = toPositionBeats(bar, beat, safeBeatsPerBar);
	const secPerBeat = secondsPerBeat(tempoBpm);
	const points = normalizeSyncPoints(syncPoints, safeBeatsPerBar);

	if (points.length === 0) {
		return Number((targetBeats * secPerBeat).toFixed(4));
	}

	const first = points[0];

	if (first === undefined) {
		return Number((targetBeats * secPerBeat).toFixed(4));
	}

	if (targetBeats <= first.positionBeats) {
		const delta = (targetBeats - first.positionBeats) * secPerBeat;

		return Number(Math.max(0, first.timeSec + delta).toFixed(4));
	}

	for (let i = 0; i < points.length - 1; i += 1) {
		const current = points[i];
		const next = points[i + 1];

		if (current === undefined || next === undefined) {
			continue;
		}

		if (targetBeats >= current.positionBeats && targetBeats <= next.positionBeats) {
			const span = next.positionBeats - current.positionBeats;

			if (span <= 0) {
				return Number(current.timeSec.toFixed(4));
			}

			const ratio = (targetBeats - current.positionBeats) / span;

			return Number((current.timeSec + ratio * (next.timeSec - current.timeSec)).toFixed(4));
		}
	}

	const last = points.at(-1);

	if (last === undefined) {
		return Number((targetBeats * secPerBeat).toFixed(4));
	}

	return Number((last.timeSec + (targetBeats - last.positionBeats) * secPerBeat).toFixed(4));
}

export interface PlayheadBarPosition {
	readonly bar: number;
	readonly beat: number;
	readonly progressInBar: number;
}

export function timeSecToBarBeat(
	timeSec: number,
	syncPoints: readonly ScoreSyncPoint[] = [],
	tempoBpm = 120,
	totalBars = 1,
	beatsPerBar = 4,
): PlayheadBarPosition {
	const safeBeatsPerBar = Math.max(1, beatsPerBar);
	const safeTotalBars = Math.max(1, totalBars);
	const safeTime = Math.max(0, timeSec);
	const secPerBeat = secondsPerBeat(tempoBpm);
	const points = normalizeSyncPoints(syncPoints, safeBeatsPerBar);

	let positionBeats = safeTime / secPerBeat;

	if (points.length > 0) {
		const first = points[0];
		const last = points.at(-1);

		if (first !== undefined && safeTime <= first.timeSec) {
			positionBeats = Math.max(0, first.positionBeats - (first.timeSec - safeTime) / secPerBeat);
		} else if (last !== undefined && safeTime >= last.timeSec) {
			positionBeats = last.positionBeats + (safeTime - last.timeSec) / secPerBeat;
		} else {
			for (let i = 0; i < points.length - 1; i += 1) {
				const current = points[i];
				const next = points[i + 1];

				if (current === undefined || next === undefined) {
					continue;
				}

				if (safeTime >= current.timeSec && safeTime <= next.timeSec) {
					const spanSec = next.timeSec - current.timeSec;
					const ratio = spanSec > 0 ? (safeTime - current.timeSec) / spanSec : 0;
					positionBeats = current.positionBeats + ratio * (next.positionBeats - current.positionBeats);
					break;
				}
			}
		}
	}

	const maxBeats = safeTotalBars * safeBeatsPerBar - 1e-4;
	const clampedBeats = Math.min(Math.max(0, positionBeats), Math.max(0, maxBeats));
	const barIndex = Math.floor(clampedBeats / safeBeatsPerBar);
	const beatOffset = clampedBeats - barIndex * safeBeatsPerBar;

	return {
		bar: Math.min(safeTotalBars, barIndex + 1),
		beat: Math.floor(beatOffset) + 1,
		progressInBar: Math.min(1, Math.max(0, beatOffset / safeBeatsPerBar)),
	};
}

export function barRangeToTimeRange(
	startBar: number,
	endBar: number,
	syncPoints: readonly ScoreSyncPoint[] = [],
	tempoBpm = 120,
	beatsPerBar = 4,
): { readonly startSec: number; readonly endSec: number } {
	const low = Math.max(1, Math.min(startBar, endBar));
	const high = Math.max(low, Math.max(startBar, endBar));

	return {
		startSec: barBeatToTimeSec(low, 1, syncPoints, tempoBpm, beatsPerBar),
		endSec: barBeatToTimeSec(high + 1, 1, syncPoints, tempoBpm, beatsPerBar),
	};
}

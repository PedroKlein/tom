export interface FretPosition {
	/** 1 is the highest string, as tab and alphaTex number them. */
	readonly string: number;
	readonly fret: number;
}

export interface FingeringOptions {
	readonly maxFret?: number;
}

interface Candidate {
	readonly positions: readonly (FretPosition | null)[];
	readonly cost: number;
	readonly low: number | null;
}

const DEFAULT_MAX_FRET = 19;
const COMFORTABLE_SPAN = 3;
const MAX_SPAN = 4;
const KEPT_CANDIDATES = 24;

function fold(midi: number, lowest: number, highest: number): number {
	let pitch = midi;

	while (pitch < lowest) {
		pitch += 12;
	}

	while (pitch > highest) {
		pitch -= 12;
	}

	return pitch;
}

function shapeCost(positions: readonly (FretPosition | null)[]): {
	readonly cost: number;
	readonly low: number | null;
} {
	const fretted = positions.flatMap((pos) => (pos !== null && pos.fret > 0 ? [pos.fret] : []));

	if (fretted.length === 0) {
		return { cost: 0, low: null };
	}

	const low = Math.min(...fretted);
	const high = Math.max(...fretted);
	const span = high - low;

	return {
		cost: 0.15 * low + Math.max(0, span - COMFORTABLE_SPAN) * 1.5 + Math.max(0, high - 12) * 0.3,
		low,
	};
}

function shapesOf(
	pitches: readonly number[],
	openStrings: readonly number[],
	maxFret: number,
	spanLimit: number,
): Candidate[] {
	const found: Candidate[] = [];
	const chosen: (FretPosition | null)[] = pitches.map(() => null);
	const used = new Set<number>();

	const place = (index: number): void => {
		if (index === pitches.length) {
			const frets = chosen.flatMap((pos) => (pos !== null && pos.fret > 0 ? [pos.fret] : []));

			if (frets.length === 0 || Math.max(...frets) - Math.min(...frets) <= spanLimit) {
				found.push({ positions: [...chosen], ...shapeCost(chosen) });
			}

			return;
		}

		const pitch = pitches[index] ?? 0;

		openStrings.forEach((open, stringIndex) => {
			const fret = pitch - open;

			if (fret < 0 || fret > maxFret || used.has(stringIndex)) {
				return;
			}

			used.add(stringIndex);
			chosen[index] = { string: openStrings.length - stringIndex, fret };
			place(index + 1);
			chosen[index] = null;
			used.delete(stringIndex);
		});
	};

	place(0);
	found.sort((a, b) => a.cost - b.cost);

	return found.slice(0, KEPT_CANDIDATES);
}

// A chord with more notes than strings, or two notes only one string can play, loses inner notes until it fits; the
// lowest and highest notes, which carry the bass and the tune, go last.
function playableShapes(pitches: readonly number[], openStrings: readonly number[], maxFret: number): Candidate[] {
	const order = pitches.map((midi, index) => ({ midi, index })).sort((a, b) => a.midi - b.midi);
	const dropOrder = [...order.slice(1, -1).reverse(), ...order.slice(-1), ...order.slice(0, 1)];
	const dropped = new Set<number>();

	for (;;) {
		const kept = pitches.flatMap((midi, index) => (dropped.has(index) ? [] : [{ midi, index }]));

		const shapes = [MAX_SPAN, maxFret].reduce<Candidate[]>(
			(found, limit) =>
				found.length > 0
					? found
					: shapesOf(
							kept.map((note) => note.midi),
							openStrings,
							maxFret,
							limit,
						),
			[],
		);

		if (shapes.length > 0 || kept.length === 0) {
			return shapes.map((shape) => {
				const positions: (FretPosition | null)[] = pitches.map(() => null);

				kept.forEach((note, keptIndex) => {
					positions[note.index] = shape.positions[keptIndex] ?? null;
				});

				return { ...shape, positions };
			});
		}

		const next = dropOrder[dropped.size];

		if (next === undefined) {
			return [];
		}

		dropped.add(next.index);
	}
}

function moveCost(from: Candidate, to: Candidate): number {
	return from.low === null || to.low === null ? 0 : Math.abs(from.low - to.low);
}

/**
 * Strings and frets for a passage of onsets, each a set of MIDI pitches struck together. `tuning` holds the open
 * strings' MIDI pitches from the lowest string to the highest. It keeps the hand in as few positions as it can, prefers
 * low positions and open strings, and keeps each chord inside a four-fret stretch when one exists. Pitches out of the
 * instrument's range move by octaves into it; a note no string is left for is null.
 */
export function fingerPassage(
	onsets: readonly (readonly number[])[],
	tuning: readonly number[],
	options: FingeringOptions = {},
): (FretPosition | null)[][] {
	const maxFret = options.maxFret ?? DEFAULT_MAX_FRET;

	if (tuning.length === 0) {
		return onsets.map((pitches) => pitches.map(() => null));
	}

	const lowest = Math.min(...tuning);
	const highest = Math.max(...tuning) + maxFret;

	const layers = onsets.map((pitches) => {
		const shapes = playableShapes(
			pitches.map((midi) => fold(midi, lowest, highest)),
			tuning,
			maxFret,
		);

		return shapes.length > 0 ? shapes : [{ positions: pitches.map(() => null), cost: 0, low: null }];
	});

	const steps: { readonly total: number; readonly from: number }[][] = [];

	layers.forEach((shapes, layer) => {
		const previous = layers[layer - 1] ?? [];
		const previousSteps = steps[layer - 1] ?? [];

		steps.push(
			shapes.map((shape) => {
				let best = { total: previous.length === 0 ? 0 : Number.POSITIVE_INFINITY, from: -1 };

				previous.forEach((prior, from) => {
					const total = (previousSteps[from]?.total ?? 0) + moveCost(prior, shape);

					if (total < best.total) {
						best = { total, from };
					}
				});

				return { total: best.total + shape.cost, from: best.from };
			}),
		);
	});

	const last = steps.at(-1) ?? [];

	let pick = last.reduce(
		(bestIndex, step, index) => (step.total < (last[bestIndex]?.total ?? 0) ? index : bestIndex),
		0,
	);

	const result: (FretPosition | null)[][] = [];

	for (let layer = layers.length - 1; layer >= 0; layer -= 1) {
		result.unshift([...(layers[layer]?.[pick]?.positions ?? [])]);
		pick = steps[layer]?.[pick]?.from ?? 0;
	}

	return result;
}

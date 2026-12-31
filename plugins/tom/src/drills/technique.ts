import type { Drill, DrillRepEntry, TempoLadderConfig } from "../domain/index.ts";
import { formatNote, type MusicI18nPreferences, parseNote } from "../i18n/index.ts";

export const KEY_CYCLE_MODES = ["circle-of-fifths", "circle-of-fourths", "chromatic", "random"] as const;
export type KeyCycleMode = (typeof KEY_CYCLE_MODES)[number];

export type KeyCycleStatus = "done" | "now" | "upcoming";

export interface KeyCycleEntry {
	readonly key: string;
	readonly label: string;
	readonly index: number;
}

export interface KeyCycleStatusEntry extends KeyCycleEntry {
	readonly status: KeyCycleStatus;
}

export interface KeyCycleSummary {
	readonly mode: KeyCycleMode;
	readonly entries: readonly KeyCycleStatusEntry[];
	readonly heldCount: number;
	readonly totalCount: number;
	readonly activeKey: string;
	readonly activeLabel: string;
	readonly allHeld: boolean;
}

export interface Generate12KeyCycleOptions {
	readonly startKey?: string;
	readonly seed?: number;
	readonly i18n?: Pick<MusicI18nPreferences, "noteNaming" | "accidentalStyle">;
}

const CIRCLE_OF_FIFTHS: readonly string[] = ["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F"];
const CIRCLE_OF_FOURTHS: readonly string[] = ["C", "F", "Bb", "Eb", "Ab", "Db", "Gb", "B", "E", "A", "D", "G"];
const CHROMATIC_KEYS: readonly string[] = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

const ENHARMONIC_EQUIVALENTS: Readonly<Record<string, string>> = {
	"C#": "Db",
	"D#": "Eb",
	Gb: "F#",
	"G#": "Ab",
	"A#": "Bb",
	Cb: "B",
	Fb: "E",
	"E#": "F",
	"B#": "C",
};

function canonicalPitchKey(key: string): string {
	const trimmed = key.trim().replaceAll("♯", "#").replaceAll("♭", "b");

	return ENHARMONIC_EQUIVALENTS[trimmed] ?? trimmed;
}

function keysMatch(a: string, b: string): boolean {
	return canonicalPitchKey(a) === canonicalPitchKey(b);
}

function seededShuffle(items: readonly string[], seed: number): string[] {
	const out = [...items];
	let state = seed >>> 0 || 1;

	for (let i = out.length - 1; i > 0; i -= 1) {
		state = (state * 1664525 + 1013904223) >>> 0;
		const j = state % (i + 1);
		const tmp = out[i];
		const swap = out[j];
		if (tmp !== undefined && swap !== undefined) {
			out[i] = swap;
			out[j] = tmp;
		}
	}

	return out;
}

export function formatKeyLabel(
	key: string,
	i18n?: Pick<MusicI18nPreferences, "noteNaming" | "accidentalStyle">,
): string {
	const parsed = parseNote(key);
	if (parsed === null) {
		return key;
	}

	return formatNote(parsed, {
		system: i18n?.noteNaming ?? "letter",
		accidentals: i18n?.accidentalStyle ?? "ascii",
	});
}

export function generate12KeyCycle(mode: KeyCycleMode, options?: Generate12KeyCycleOptions): readonly KeyCycleEntry[] {
	let ordered: readonly string[];

	if (mode === "circle-of-fifths") {
		ordered = CIRCLE_OF_FIFTHS;
	} else if (mode === "circle-of-fourths") {
		ordered = CIRCLE_OF_FOURTHS;
	} else if (mode === "chromatic") {
		ordered = CHROMATIC_KEYS;
	} else {
		const seed = options?.seed ?? 42;
		ordered = seededShuffle(CIRCLE_OF_FIFTHS, seed);
	}

	if (options?.startKey !== undefined) {
		const startIdx = ordered.findIndex((k) => keysMatch(k, options.startKey ?? ""));
		if (startIdx > 0) {
			ordered = [...ordered.slice(startIdx), ...ordered.slice(0, startIdx)];
		}
	}

	return ordered.map((key, index) => ({
		key,
		label: formatKeyLabel(key, options?.i18n),
		index,
	}));
}

export function evaluateKeyCycle(
	cycle: readonly KeyCycleEntry[],
	completedKeys: readonly string[],
	preferredActiveKey?: string,
): KeyCycleSummary {
	const firstUncompleted = cycle.find((entry) => !completedKeys.some((done) => keysMatch(done, entry.key)));

	const preferredEntry =
		preferredActiveKey !== undefined ? cycle.find((entry) => keysMatch(entry.key, preferredActiveKey)) : undefined;

	const activeEntry = preferredEntry ?? firstUncompleted ?? cycle[0];
	const activeKey = activeEntry?.key ?? "C";
	const activeLabel = activeEntry?.label ?? "C";

	const entries: KeyCycleStatusEntry[] = cycle.map((entry) => {
		const isDone = completedKeys.some((done) => keysMatch(done, entry.key));
		const isNow = keysMatch(entry.key, activeKey);

		let status: KeyCycleStatus = "upcoming";
		if (isNow && !isDone) {
			status = "now";
		} else if (isDone) {
			status = "done";
		} else if (isNow) {
			status = "now";
		}

		return { ...entry, status };
	});

	const heldCount = cycle.filter((entry) => completedKeys.some((done) => keysMatch(done, entry.key))).length;

	return {
		mode: "circle-of-fifths",
		entries,
		heldCount,
		totalCount: cycle.length,
		activeKey,
		activeLabel,
		allHeld: heldCount >= cycle.length,
	};
}

export function toggleCompletedKey(completedKeys: readonly string[], key: string): readonly string[] {
	const exists = completedKeys.some((item) => keysMatch(item, key));
	if (exists) {
		return completedKeys.filter((item) => !keysMatch(item, key));
	}

	return [...completedKeys, key];
}

export function nextUncompletedKey(
	cycle: readonly KeyCycleEntry[],
	completedKeys: readonly string[],
	afterKey?: string,
): string | null {
	const startIdx = afterKey !== undefined ? cycle.findIndex((entry) => keysMatch(entry.key, afterKey)) : -1;

	for (let offset = 1; offset <= cycle.length; offset += 1) {
		const candidate = cycle[(startIdx + offset) % cycle.length];
		if (candidate !== undefined && !completedKeys.some((done) => keysMatch(done, candidate.key))) {
			return candidate.key;
		}
	}

	return null;
}

export interface TempoLadderOptions {
	readonly startBpm: number;
	readonly targetBpm: number;
	readonly stepBpm: number;
	readonly cleanRepsToAdvance: number;
	readonly dropBpmOnMiss?: number;
	readonly initialBpm?: number;
	readonly initialCleanStreak?: number;
	readonly initialHistory?: readonly DrillRepEntry[];
}

export interface TempoLadderStep {
	readonly bpm: number;
	readonly status: KeyCycleStatus;
}

export interface TempoLadderState {
	readonly startBpm: number;
	readonly targetBpm: number;
	readonly stepBpm: number;
	readonly cleanRepsToAdvance: number;
	readonly dropBpmOnMiss: number;
	readonly currentBpm: number;
	readonly cleanStreak: number;
	readonly completed: boolean;
	readonly totalCleanReps: number;
	readonly totalMissedReps: number;
	readonly repHistory: readonly DrillRepEntry[];
}

export interface RecordDrillRepInput {
	readonly clean: boolean;
	readonly key?: string;
	readonly reps?: number;
	readonly date?: string;
	readonly notes?: string;
}

export interface RecordDrillRepResult {
	readonly state: TempoLadderState;
	readonly advanced: boolean;
	readonly dropped: boolean;
	readonly reachedTarget: boolean;
	readonly entry: DrillRepEntry;
}

export function tempoLadderOptionsFromConfig(
	config: TempoLadderConfig,
	extra?: Pick<TempoLadderOptions, "dropBpmOnMiss" | "initialBpm" | "initialCleanStreak" | "initialHistory">,
): TempoLadderOptions {
	return {
		startBpm: config.startBpm,
		targetBpm: config.targetBpm,
		stepBpm: config.stepBpm,
		cleanRepsToAdvance: config.repsPerStep,
		...(extra ?? {}),
	};
}

export function toDrillTempoLadderConfig(state: TempoLadderState): TempoLadderConfig {
	return {
		startBpm: state.startBpm,
		targetBpm: state.targetBpm,
		stepBpm: state.stepBpm,
		repsPerStep: state.cleanRepsToAdvance,
	};
}

export function createTempoLadderState(options: TempoLadderOptions): TempoLadderState {
	const startBpm = Math.max(20, Math.min(400, Math.round(options.startBpm)));
	const targetBpm = Math.max(startBpm, Math.min(400, Math.round(options.targetBpm)));
	const stepBpm = Math.max(1, Math.min(100, Math.round(options.stepBpm)));
	const cleanRepsToAdvance = Math.max(1, Math.round(options.cleanRepsToAdvance));
	const dropBpmOnMiss = Math.max(0, Math.round(options.dropBpmOnMiss ?? 0));

	const currentBpm =
		options.initialBpm !== undefined
			? Math.max(startBpm, Math.min(targetBpm, Math.round(options.initialBpm)))
			: startBpm;

	const cleanStreak = Math.max(0, Math.min(cleanRepsToAdvance, Math.round(options.initialCleanStreak ?? 0)));
	const repHistory = options.initialHistory ? [...options.initialHistory] : [];
	const totalCleanReps = repHistory.filter((entry) => entry.clean).length;
	const totalMissedReps = repHistory.filter((entry) => !entry.clean).length;

	return {
		startBpm,
		targetBpm,
		stepBpm,
		cleanRepsToAdvance,
		dropBpmOnMiss,
		currentBpm,
		cleanStreak,
		completed: currentBpm >= targetBpm && cleanStreak >= cleanRepsToAdvance,
		totalCleanReps,
		totalMissedReps,
		repHistory,
	};
}

export function recordTempoLadderRep(state: TempoLadderState, input: RecordDrillRepInput): RecordDrillRepResult {
	const reps = Math.max(1, Math.round(input.reps ?? 1));
	const date = input.date ?? new Date().toISOString();

	const entry: DrillRepEntry = {
		date,
		...(input.key !== undefined ? { key: input.key } : {}),
		bpm: state.currentBpm,
		reps,
		clean: input.clean,
		...(input.notes !== undefined ? { notes: input.notes } : {}),
	};

	const repHistory = [...state.repHistory, entry];

	if (!input.clean) {
		const nextBpm = Math.max(state.startBpm, state.currentBpm - state.dropBpmOnMiss);
		const dropped = nextBpm < state.currentBpm;

		return {
			state: {
				...state,
				currentBpm: nextBpm,
				cleanStreak: 0,
				completed: false,
				totalMissedReps: state.totalMissedReps + 1,
				repHistory,
			},
			advanced: false,
			dropped,
			reachedTarget: false,
			entry,
		};
	}

	const nextStreak = state.cleanStreak + 1;
	const totalCleanReps = state.totalCleanReps + 1;

	if (nextStreak >= state.cleanRepsToAdvance) {
		if (state.currentBpm < state.targetBpm) {
			const nextBpm = Math.min(state.targetBpm, state.currentBpm + state.stepBpm);

			return {
				state: {
					...state,
					currentBpm: nextBpm,
					cleanStreak: 0,
					completed: false,
					totalCleanReps,
					repHistory,
				},
				advanced: true,
				dropped: false,
				reachedTarget: false,
				entry,
			};
		}

		return {
			state: {
				...state,
				currentBpm: state.targetBpm,
				cleanStreak: state.cleanRepsToAdvance,
				completed: true,
				totalCleanReps,
				repHistory,
			},
			advanced: false,
			dropped: false,
			reachedTarget: true,
			entry,
		};
	}

	return {
		state: {
			...state,
			cleanStreak: nextStreak,
			completed: false,
			totalCleanReps,
			repHistory,
		},
		advanced: false,
		dropped: false,
		reachedTarget: false,
		entry,
	};
}

export function resetTempoLadderState(state: TempoLadderState, clearHistory = false): TempoLadderState {
	return {
		...state,
		currentBpm: state.startBpm,
		cleanStreak: 0,
		completed: false,
		...(clearHistory
			? {
					totalCleanReps: 0,
					totalMissedReps: 0,
					repHistory: [],
				}
			: {}),
	};
}

function resolveStepStatus(bpm: number, currentBpm: number, completed: boolean): KeyCycleStatus {
	if (completed || bpm < currentBpm) {
		return "done";
	}

	if (bpm === currentBpm) {
		return "now";
	}

	return "upcoming";
}

export function getTempoLadderSteps(state: TempoLadderState): readonly TempoLadderStep[] {
	const steps: TempoLadderStep[] = [];

	for (let bpm = state.startBpm; bpm < state.targetBpm; bpm += state.stepBpm) {
		steps.push({
			bpm,
			status: resolveStepStatus(bpm, state.currentBpm, state.completed),
		});
	}

	steps.push({
		bpm: state.targetBpm,
		status: resolveStepStatus(state.targetBpm, state.currentBpm, state.completed),
	});

	return steps;
}

export function createDefaultTechniqueDrill(): Drill {
	const baseDate = "2026-06-01T10:00:00.000Z";
	const historyBpms = [76, 80, 84, 84, 88, 92, 92];

	const repHistory: DrillRepEntry[] = historyBpms.map((bpm, idx) => ({
		date: `2026-05-${String(25 + idx).padStart(2, "0")}T10:00:00.000Z`,
		key: idx < 4 ? "G" : "D",
		bpm,
		reps: 5,
		clean: true,
	}));

	return {
		id: "giuliani-op1-pima",
		title: "Giuliani Op. 1 (p-i-m-a)",
		category: "etude",
		instrumentIds: ["nylon-guitar"],
		cycle12Keys: true,
		completedKeys: ["C", "G", "Bb", "F"],
		tempoLadder: {
			startBpm: 76,
			targetBpm: 108,
			stepBpm: 8,
			repsPerStep: 5,
		},
		repHistory,
		notes: "Keep right-hand thumb relaxed and plant i-m-a cleanly between arpeggio shifts.",
		createdAt: baseDate,
		updatedAt: baseDate,
	};
}

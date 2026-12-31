import {
	type PracticeLogBlock,
	type PracticeLogEntry,
	parsePracticeLogEntry,
	type Skill,
	type Song,
} from "../domain/index.ts";
import type { TomLibraryStore } from "../store/index.ts";
import { recomputeSkillStatuses } from "./skills-graph.ts";

export interface WeeklyKeyScheduleItem {
	readonly index: number;
	readonly majorRoot: string;
	readonly relativeMinor: string;
	readonly key: string;
}

export const CIRCLE_OF_FOURTHS_KEYS: readonly WeeklyKeyScheduleItem[] = [
	{ index: 0, majorRoot: "C", relativeMinor: "Am", key: "C / Am" },
	{ index: 1, majorRoot: "F", relativeMinor: "Dm", key: "F / Dm" },
	{ index: 2, majorRoot: "Bb", relativeMinor: "Gm", key: "Bb / Gm" },
	{ index: 3, majorRoot: "Eb", relativeMinor: "Cm", key: "Eb / Cm" },
	{ index: 4, majorRoot: "Ab", relativeMinor: "Fm", key: "Ab / Fm" },
	{ index: 5, majorRoot: "Db", relativeMinor: "Bbm", key: "Db / Bbm" },
	{ index: 6, majorRoot: "Gb", relativeMinor: "Ebm", key: "Gb / Ebm" },
	{ index: 7, majorRoot: "B", relativeMinor: "G#m", key: "B / G#m" },
	{ index: 8, majorRoot: "E", relativeMinor: "C#m", key: "E / C#m" },
	{ index: 9, majorRoot: "A", relativeMinor: "F#m", key: "A / F#m" },
	{ index: 10, majorRoot: "D", relativeMinor: "Bm", key: "D / Bm" },
	{ index: 11, majorRoot: "G", relativeMinor: "Em", key: "G / Em" },
];

export interface WeeklyKeyInfo extends WeeklyKeyScheduleItem {
	readonly isoWeek: string;
	readonly isoYear: number;
	readonly weekNumber: number;
}

export interface RustySongCandidate {
	readonly songId: string;
	readonly title: string;
	readonly artist: string;
	readonly state: Song["state"];
	readonly daysSincePracticed: number;
	readonly lastPracticedAt?: string;
}

export type DailyPracticeMode = "full" | "short";

export interface DailyPracticePlanBlock {
	readonly id: string;
	readonly category: "technique" | "theory" | "ear-rhythm" | "repertoire";
	readonly kind: PracticeLogBlock["kind"];
	readonly itemId?: string;
	readonly label: string;
	readonly durationMin: number;
	readonly notes: string;
	readonly isEnjoyableClosing: boolean;
}

export interface DailyPracticePlan {
	readonly mode: DailyPracticeMode;
	readonly totalMinutes: number;
	readonly weeklyKey: WeeklyKeyInfo;
	readonly rustySongs: readonly RustySongCandidate[];
	readonly blocks: readonly DailyPracticePlanBlock[];
	readonly endsOnEnjoyablePiece: boolean;
}

export interface WeeklyRoutineSummary {
	readonly weeklyKey: WeeklyKeyInfo;
	readonly rustyThresholdDays: number;
	readonly rustySongs: readonly RustySongCandidate[];
	readonly fullPlan: DailyPracticePlan;
	readonly shortPlan: DailyPracticePlan;
}

export const DEFAULT_RUSTY_THRESHOLD_DAYS = 14;
const MS_PER_DAY = 86_400_000;

function computeIsoWeek(date: Date): {
	readonly isoYear: number;
	readonly weekNumber: number;
	readonly isoWeek: string;
} {
	const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
	const dayNum = utc.getUTCDay() === 0 ? 7 : utc.getUTCDay();
	utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
	const isoYear = utc.getUTCFullYear();
	const yearStart = new Date(Date.UTC(isoYear, 0, 1));
	const weekNumber = Math.ceil(((utc.getTime() - yearStart.getTime()) / MS_PER_DAY + 1) / 7);
	const isoWeek = `${String(isoYear)}-W${String(weekNumber).padStart(2, "0")}`;

	return { isoYear, weekNumber, isoWeek };
}

export function getWeeklyKeyForDate(dateInput: Date | string = new Date()): WeeklyKeyInfo {
	const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
	const { isoYear, weekNumber, isoWeek } = computeIsoWeek(date);
	const absoluteWeekIndex = isoYear * 53 + (weekNumber - 1);

	const index =
		((absoluteWeekIndex % CIRCLE_OF_FOURTHS_KEYS.length) + CIRCLE_OF_FOURTHS_KEYS.length) %
		CIRCLE_OF_FOURTHS_KEYS.length;

	const item: WeeklyKeyScheduleItem = CIRCLE_OF_FOURTHS_KEYS[index] ?? {
		index: 0,
		majorRoot: "C",
		relativeMinor: "Am",
		key: "C / Am",
	};

	return {
		...item,
		isoWeek,
		isoYear,
		weekNumber,
	};
}

function resolveNowDate(now?: Date | string): Date {
	if (now === undefined) {
		return new Date();
	}

	return typeof now === "string" ? new Date(now) : now;
}

export function findRustySongs(
	songs: readonly Song[],
	options?: { readonly now?: Date | string; readonly thresholdDays?: number },
): RustySongCandidate[] {
	const nowDate = resolveNowDate(options?.now);

	const thresholdDays = options?.thresholdDays ?? DEFAULT_RUSTY_THRESHOLD_DAYS;
	const nowMs = nowDate.getTime();
	const results: RustySongCandidate[] = [];

	for (const song of songs) {
		if (song.state === "want-to-learn") {
			continue;
		}

		const referenceDateStr = song.lastPracticedAt ?? song.updatedAt;
		const parsedMs = Date.parse(referenceDateStr);

		const daysSincePracticed = Number.isNaN(parsedMs)
			? thresholdDays + 1
			: Math.max(0, Math.floor((nowMs - parsedMs) / MS_PER_DAY));

		if (song.state === "rusty" || daysSincePracticed >= thresholdDays) {
			results.push({
				songId: song.id,
				title: song.title,
				artist: song.artist,
				state: song.state,
				daysSincePracticed,
				...(song.lastPracticedAt !== undefined ? { lastPracticedAt: song.lastPracticedAt } : {}),
			});
		}
	}

	return results.sort((a, b) => b.daysSincePracticed - a.daysSincePracticed || a.title.localeCompare(b.title));
}

export function buildDailyPracticePlan(input: {
	readonly mode: DailyPracticeMode;
	readonly songs: readonly Song[];
	readonly skills: readonly Skill[];
	readonly now?: Date | string;
	readonly rustyThresholdDays?: number;
}): DailyPracticePlan {
	const weeklyKey = getWeeklyKeyForDate(input.now);

	const rustySongs = findRustySongs(input.songs, {
		now: input.now,
		thresholdDays: input.rustyThresholdDays,
	});

	const normalizedSkills = recomputeSkillStatuses(input.skills);

	const nextSkill =
		normalizedSkills.find((skill) => skill.status === "checking") ??
		normalizedSkills.find((skill) => skill.status === "ready");

	const enjoyableSong =
		input.songs.find((song) => song.state === "playable") ??
		input.songs.find((song) => song.state === "practicing") ??
		input.songs[0];

	const rustyLead = rustySongs[0];
	const isFull = input.mode === "full";

	const techniqueMin = isFull ? 8 : 4;
	const theoryMin = isFull ? 8 : 4;
	const earRhythmMin = isFull ? 8 : 4;
	const repertoireMin = isFull ? 12 : 6;

	const blocks: DailyPracticePlanBlock[] = [
		{
			id: "block-technique",
			category: "technique",
			kind: "drill",
			label: `Warmup & scales in ${weeklyKey.key}`,
			durationMin: techniqueMin,
			notes: `Tom da semana (${weeklyKey.isoWeek}): arpeggios, voicings, and fret/key landmarks in ${weeklyKey.majorRoot} / ${weeklyKey.relativeMinor}.`,
			isEnjoyableClosing: false,
		},
		{
			id: "block-theory",
			category: "theory",
			kind: "skill",
			...(nextSkill !== undefined ? { itemId: nextSkill.id } : {}),
			label: nextSkill !== undefined ? `Study: ${nextSkill.title}` : "Reading & harmony focus",
			durationMin: theoryMin,
			notes:
				nextSkill !== undefined
					? `Next unlocked node on Skills Map (${nextSkill.domain}).`
					: "Short reading and harmonic analysis check.",
			isEnjoyableClosing: false,
		},
		{
			id: "block-ear-rhythm",
			category: "ear-rhythm",
			kind: "rhythm",
			label:
				rustyLead !== undefined
					? `Groove & rusty bar refresh: ${rustyLead.title}`
					: "Rhythm Lab · Bossa batida & pocket check",
			durationMin: earRhythmMin,
			notes:
				rustyLead !== undefined
					? `Resurfaced after ${String(rustyLead.daysSincePracticed)} days — lock tempo and key transitions.`
					: "Gap-click metronome + millisecond timing check.",
			isEnjoyableClosing: false,
		},
		{
			id: "block-repertoire-closing",
			category: "repertoire",
			kind: "song",
			...(enjoyableSong !== undefined ? { itemId: enjoyableSong.id } : {}),
			label: enjoyableSong !== undefined ? `Play through: ${enjoyableSong.title}` : "Play through a favorite piece",
			durationMin: repertoireMin,
			notes: "Always finish the session playing something enjoyable from start to finish.",
			isEnjoyableClosing: true,
		},
	];

	const totalMinutes = blocks.reduce((sum, block) => sum + block.durationMin, 0);
	const lastBlock = blocks[blocks.length - 1];

	return {
		mode: input.mode,
		totalMinutes,
		weeklyKey,
		rustySongs,
		blocks,
		endsOnEnjoyablePiece: lastBlock?.isEnjoyableClosing === true,
	};
}

export function buildWeeklyRoutineSummary(input: {
	readonly songs: readonly Song[];
	readonly skills: readonly Skill[];
	readonly now?: Date | string;
	readonly rustyThresholdDays?: number;
}): WeeklyRoutineSummary {
	const rustyThresholdDays = input.rustyThresholdDays ?? DEFAULT_RUSTY_THRESHOLD_DAYS;
	const weeklyKey = getWeeklyKeyForDate(input.now);

	const rustySongs = findRustySongs(input.songs, {
		now: input.now,
		thresholdDays: rustyThresholdDays,
	});

	const fullPlan = buildDailyPracticePlan({
		mode: "full",
		songs: input.songs,
		skills: input.skills,
		now: input.now,
		rustyThresholdDays,
	});

	const shortPlan = buildDailyPracticePlan({
		mode: "short",
		songs: input.songs,
		skills: input.skills,
		now: input.now,
		rustyThresholdDays,
	});

	return {
		weeklyKey,
		rustyThresholdDays,
		rustySongs,
		fullPlan,
		shortPlan,
	};
}

export interface BuildPracticeLogInput {
	readonly id?: string;
	readonly date?: string;
	readonly instrumentId: string;
	readonly durationMin?: number;
	readonly weeklyKey?: string;
	readonly blocks: readonly PracticeLogBlock[];
	readonly endedOnEnjoyablePiece?: boolean;
	readonly notes?: string;
}

export function buildPracticeLogEntry(input: BuildPracticeLogInput): PracticeLogEntry {
	const date = input.date ?? new Date().toISOString();
	const computedDuration = input.blocks.reduce((sum, block) => sum + block.durationMin, 0);
	const durationMin = input.durationMin ?? (computedDuration > 0 ? computedDuration : 1);
	const weeklyKey = input.weeklyKey ?? getWeeklyKeyForDate(date).key;

	const id =
		input.id !== undefined && input.id.trim().length > 0
			? input.id.trim()
			: `pl-${date.slice(0, 10)}-${String(Date.now())}`;

	return parsePracticeLogEntry({
		id,
		date,
		durationMin,
		instrumentId: input.instrumentId,
		weeklyKey,
		blocks: [...input.blocks],
		endedOnEnjoyablePiece: input.endedOnEnjoyablePiece ?? true,
		...(input.notes !== undefined && input.notes.trim().length > 0 ? { notes: input.notes.trim() } : {}),
	});
}

export async function recordPracticeSession(
	store: TomLibraryStore,
	input: BuildPracticeLogInput,
): Promise<PracticeLogEntry> {
	const entry = buildPracticeLogEntry(input);

	return store.appendPracticeLog(entry);
}

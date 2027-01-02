import type { StemId } from "../audio/index.ts";
import type { SongSection } from "../domain/index.ts";
import type { NotationLayers } from "../notation/index.ts";
import { barBeatToTimeSec, barRangeToTimeRange, timeSecToBarBeat } from "../notation/index.ts";
import type { PracticeSource, StageKind } from "./practice-source.ts";

export const STAGE_LAYER_KEYS = [
	"standardStaff",
	"tab",
	"chordSymbols",
	"romanNumerals",
	"fingerings",
	"lyrics",
] as const satisfies readonly (keyof NotationLayers)[];

export interface StageLoop {
	readonly label: string;
	readonly startSec: number;
	readonly endSec: number;
	readonly startBar?: number;
	readonly endBar?: number;
	readonly sectionId?: string;
}

export interface StageStem {
	readonly id: StemId;
	readonly gain: number;
	readonly muted: boolean;
	readonly solo: boolean;
}

export interface StageLive {
	readonly stage: StageKind;
	readonly media: "video" | "audio" | "synth" | "none";
	readonly loaded: boolean;
	readonly playing: boolean;
	readonly timeSec: number;
	readonly durationSec: number;
	readonly bar?: number;
	readonly sectionId?: string;
	readonly loop: StageLoop | null;
	readonly speedPercent: number;
	readonly transpose: number;
	readonly stems: readonly StageStem[];
	readonly layers?: Readonly<Partial<Record<(typeof STAGE_LAYER_KEYS)[number], boolean>>>;
}

export interface StageCommand {
	readonly op: "read" | "seek" | "play" | "pause" | "loop" | "clear-loop" | "speed" | "stem" | "layers";
	readonly timeSec?: number;
	readonly bar?: number;
	readonly section?: string;
	readonly startBar?: number;
	readonly endBar?: number;
	readonly percent?: number;
	readonly stem?: StemId;
	readonly gain?: number;
	readonly muted?: boolean;
	readonly solo?: boolean;
	readonly layers?: Readonly<Partial<Record<(typeof STAGE_LAYER_KEYS)[number], boolean>>>;
}

export interface StageHandler {
	read(): StageLive;
	run(command: StageCommand): void;
}

export class StageCommandError extends Error {}

function lastBar(source: PracticeSource): number {
	const fromSync = Math.max(0, ...(source.syncPoints ?? []).map((point) => point.bar));
	const fromSections = Math.max(0, ...(source.sections ?? []).map((section) => section.endBar ?? 0));

	return Math.max(1, fromSync, fromSections);
}

export function barAt(source: PracticeSource, timeSec: number): number | undefined {
	if ((source.syncPoints ?? []).length === 0) {
		return undefined;
	}

	return timeSecToBarBeat(timeSec, source.syncPoints, source.bpm ?? 120, lastBar(source)).bar;
}

export function sectionAt(sections: readonly SongSection[], timeSec: number): SongSection | undefined {
	return sections.findLast((section) => section.startSec <= timeSec && timeSec < section.endSec);
}

// A name from the agent or the person: a label ("Chorus") many sections share picks the one playing now, else the
// next one, else the first; any other name is a section's id ("chorus-2").
export function findSection(sections: readonly SongSection[], name: string, timeSec: number): SongSection | undefined {
	const wanted = name.trim().toLowerCase();
	const named = sections.filter((section) => section.label.toLowerCase() === wanted);

	return (
		named.find((section) => section.startSec <= timeSec && timeSec < section.endSec) ??
		named.find((section) => section.startSec >= timeSec) ??
		named[0] ??
		sections.find((section) => section.id.toLowerCase() === wanted)
	);
}

function needSection(source: PracticeSource, name: string, timeSec: number): SongSection {
	const sections = source.sections ?? [];
	const found = findSection(sections, name, timeSec);

	if (found === undefined) {
		const known = sections.map((section) => `${section.id} (${section.label})`).join(", ");

		throw new StageCommandError(
			known.length === 0 ? "this song has no sections" : `no section "${name}"; sections: ${known}`,
		);
	}

	return found;
}

function needBars(source: PracticeSource): void {
	if ((source.syncPoints ?? []).length === 0) {
		throw new StageCommandError("this song has no bar timing; use a section or a time in seconds");
	}
}

export function barTime(source: PracticeSource, bar: number): number {
	needBars(source);

	return barBeatToTimeSec(bar, 1, source.syncPoints, source.bpm ?? 120);
}

export function seekTarget(source: PracticeSource, command: StageCommand, nowSec: number): number {
	if (command.section !== undefined) {
		return needSection(source, command.section, nowSec).startSec;
	}

	if (command.bar !== undefined) {
		return barTime(source, command.bar);
	}

	if (command.timeSec !== undefined) {
		return command.timeSec;
	}

	throw new StageCommandError("seek needs a section, a bar or a time");
}

export function loopTarget(source: PracticeSource, command: StageCommand, nowSec: number): StageLoop {
	if (command.section !== undefined) {
		const section = needSection(source, command.section, nowSec);

		return {
			label: section.label,
			startSec: section.startSec,
			endSec: section.endSec,
			sectionId: section.id,
			...(section.startBar !== undefined && section.endBar !== undefined
				? { startBar: section.startBar, endBar: section.endBar }
				: {}),
		};
	}

	if (command.startBar === undefined) {
		throw new StageCommandError("a loop needs a section or a bar range");
	}

	needBars(source);
	const startBar = command.startBar;
	const endBar = Math.max(startBar, command.endBar ?? startBar);
	const range = barRangeToTimeRange(startBar, endBar, source.syncPoints, source.bpm ?? 120);

	return { label: `${String(startBar)}–${String(endBar)}`, startBar, endBar, ...range };
}

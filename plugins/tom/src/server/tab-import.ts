import type * as AlphaTabTypes from "@coderline/alphatab";
import type { ScoreSyncPoint } from "../domain/index.ts";
import alphaTab from "../notation/vendor/alphatab.cjs";

export type TabFormat = "alphatex" | "musicxml" | "guitarpro";

export interface TabSource {
	/** alphaTex or MusicXML text, or a Guitar Pro (or MusicXML) file's bytes. */
	readonly data: string | Uint8Array;
	readonly format: TabFormat;
	/** The track to keep, zero-based; the first with a tab staff when left out. */
	readonly track?: number | undefined;
}

export interface TabChord {
	readonly bar: number;
	/** 1-based, in quarter notes from the bar's start. */
	readonly beat: number;
	readonly name: string;
}

export interface ImportedTab {
	/** The kept track as alphaTex, as Tom stores a song's score. */
	readonly alphaTex: string;
	readonly title: string;
	readonly trackName: string;
	/** Open strings as MIDI pitches, from the highest string to the lowest; empty for an unstringed track. */
	readonly tuning: readonly number[];
	readonly capo: number;
	readonly bpm: number;
	readonly chords: readonly TabChord[];
	/** Every sounding note onset (tied continuations and dead notes left out), for aligning to a recording. */
	readonly notes: readonly { readonly q: number; readonly pitch: number }[];
	readonly barStarts: readonly { readonly bar: number; readonly quarter: number }[];
	readonly endQuarter: number;
}

export class TabImportFailed extends Error {}

const TICKS_PER_QUARTER = 960;

function loadScore(source: TabSource): AlphaTabTypes.model.Score {
	const settings = new alphaTab.Settings();

	try {
		if (source.format === "alphatex") {
			const text = typeof source.data === "string" ? source.data : new TextDecoder().decode(source.data);

			return alphaTab.importer.ScoreLoader.loadAlphaTex(text, settings);
		}

		const bytes = typeof source.data === "string" ? new TextEncoder().encode(source.data) : source.data;

		return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
	} catch (error) {
		throw new TabImportFailed(`The ${source.format} tab could not be read: ${readError(error)}`);
	}
}

// alphaTab wraps alphaTex's line-by-line diagnostics in the cause of the error it throws; the agent that wrote the tab
// needs them to fix it.
function readError(error: unknown): string {
	for (let current = error; current instanceof Error; current = current.cause) {
		if (current instanceof alphaTab.importer.AlphaTexErrorWithDiagnostics) {
			const lines = [...current.iterateDiagnostics()]
				.filter((item) => item.severity === alphaTab.importer.alphaTex.AlphaTexDiagnosticsSeverity.Error)
				.slice(0, 10)
				.map((item) =>
					item.start === undefined
						? item.message
						: `line ${String(item.start.line)}:${String(item.start.col)} ${item.message}`,
				);

			if (lines.length > 0) {
				return lines.join("; ");
			}
		}
	}

	return error instanceof Error ? error.message : String(error);
}

function pickTrack(score: AlphaTabTypes.model.Score, wanted: number | undefined): AlphaTabTypes.model.Track {
	if (wanted !== undefined) {
		const track = score.tracks[wanted];

		if (track === undefined) {
			throw new TabImportFailed(
				`The tab has ${String(score.tracks.length)} tracks; track ${String(wanted)} isn't one`,
			);
		}

		return track;
	}

	// Guitar Pro stores a tuning on every track, a piano's too; a tab staff tells the fretted instrument.
	const track =
		score.tracks.find((candidate) => candidate.staves.some((staff) => staff.isStringed && staff.showTablature)) ??
		score.tracks[0];

	if (track === undefined) {
		throw new TabImportFailed("The tab has no tracks");
	}

	return track;
}

// Reads a person's tab (typed alphaTex, MusicXML, or a Guitar Pro file) into one track of alphaTex plus what aligning it
// to a recording needs: its notes in quarter notes, its bars, tuning and chord names.
export function importTab(source: TabSource): ImportedTab {
	const score = loadScore(source);
	const track = pickTrack(score, source.track);
	const staff = track.staves[0];

	if (staff === undefined) {
		throw new TabImportFailed("The tab's track has no staff");
	}

	const notes: { q: number; pitch: number }[] = [];
	const chords: TabChord[] = [];

	for (const bar of staff.bars) {
		const barStart = bar.masterBar.start;

		for (const voice of bar.voices) {
			for (const beat of voice.beats) {
				const q = (barStart + beat.playbackStart) / TICKS_PER_QUARTER;

				if (voice.index === 0 && beat.chord !== null && beat.chord.name.trim() !== "") {
					chords.push({
						bar: bar.index + 1,
						beat: beat.playbackStart / TICKS_PER_QUARTER + 1,
						name: beat.chord.name,
					});
				}

				for (const note of beat.notes) {
					if (!note.isTieDestination && !note.isDead) {
						notes.push({ q, pitch: note.realValue });
					}
				}
			}
		}
	}

	notes.sort((a, b) => a.q - b.q || a.pitch - b.pitch);

	if (notes.length === 0) {
		throw new TabImportFailed("The tab has no notes");
	}

	const lastBar = score.masterBars.at(-1);
	const endQuarter = lastBar === undefined ? 0 : (lastBar.start + lastBar.calculateDuration()) / TICKS_PER_QUARTER;
	const title = score.title;

	score.tracks.splice(0, score.tracks.length, track);
	track.index = 0;

	return {
		alphaTex: new alphaTab.exporter.AlphaTexExporter().exportToString(score),
		title,
		trackName: track.name,
		tuning: [...staff.tuning],
		capo: staff.capo,
		bpm: score.tempo,
		chords,
		notes,
		barStarts: score.masterBars.map((masterBar) => ({
			bar: masterBar.index + 1,
			quarter: masterBar.start / TICKS_PER_QUARTER,
		})),
		endQuarter,
	};
}

// One sync point at the start of each bar the alignment reached, at the time the recording plays that quarter.
export function tabSyncPoints(
	tab: Pick<ImportedTab, "barStarts">,
	quarterTimes: readonly { readonly quarter: number; readonly timeSec: number }[],
): ScoreSyncPoint[] {
	const sorted = [...quarterTimes].sort((a, b) => a.quarter - b.quarter);
	const first = sorted[0];
	const last = sorted.at(-1);

	if (first === undefined || last === undefined) {
		return [];
	}

	const timeAt = (quarter: number): number => {
		const next = sorted.findIndex((point) => point.quarter >= quarter);
		const after = sorted[next];
		const before = sorted[next - 1];

		if (after === undefined) {
			return last.timeSec;
		}

		if (before === undefined || after.quarter === quarter) {
			return after.timeSec;
		}

		const share = (quarter - before.quarter) / (after.quarter - before.quarter);

		return before.timeSec + share * (after.timeSec - before.timeSec);
	};

	return tab.barStarts
		.filter(({ quarter }) => quarter >= first.quarter && quarter <= last.quarter)
		.map(({ bar, quarter }) => ({ bar, beat: 1, timeSec: Number(timeAt(quarter).toFixed(3)) }));
}

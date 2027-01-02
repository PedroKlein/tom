import type * as AlphaTabTypes from "@coderline/alphatab";
import type { FormHarmonicAnalysis, ScoreFormat } from "../domain/index.ts";
import type { MusicI18nPreferences } from "../i18n/index.ts";
import { formatChord, parseChord } from "../i18n/index.ts";
import { fingerPassage } from "./fingering.ts";
import type {
	BarAnnotation,
	BarBounds,
	BeatBounds,
	NotationLayers,
	NotationMode,
	NoteFingeringAnnotation,
	ParsedScoreSummary,
	RenderedScore,
	RenderedScoreChunk,
	RenderScoreOptions,
	ScoreNoteEvent,
	ScoreNoteEvents,
	ScoreTheme,
} from "./types.ts";
import { mergeNotationLayers } from "./types.ts";
import alphaTab from "./vendor/alphatab.cjs";

const RIGHT_HAND_LABELS: Readonly<Record<number, string>> = {
	[alphaTab.model.Fingers.Thumb]: "p",
	[alphaTab.model.Fingers.IndexFinger]: "i",
	[alphaTab.model.Fingers.MiddleFinger]: "m",
	[alphaTab.model.Fingers.AnnularFinger]: "a",
	[alphaTab.model.Fingers.LittleFinger]: "c",
};

const LEFT_HAND_LABELS: Readonly<Record<number, string>> = {
	[alphaTab.model.Fingers.Thumb]: "T",
	[alphaTab.model.Fingers.IndexFinger]: "1",
	[alphaTab.model.Fingers.MiddleFinger]: "2",
	[alphaTab.model.Fingers.AnnularFinger]: "3",
	[alphaTab.model.Fingers.LittleFinger]: "4",
};

function formatChordForPreferences(raw: string, i18n?: MusicI18nPreferences): string {
	if (i18n === undefined) {
		return raw;
	}

	const parsed = parseChord(raw);
	if (parsed === null) {
		return raw;
	}

	return formatChord(parsed, {
		style: i18n.chordStyle,
		noteNaming: i18n.noteNaming,
		accidentals: i18n.accidentalStyle ?? "unicode",
	});
}

function buildSettings(
	mode: NotationMode,
	layers: NotationLayers,
	options: RenderScoreOptions,
): AlphaTabTypes.Settings {
	const settings = new alphaTab.Settings();
	settings.core.engine = "svg";
	settings.core.useWorkers = false;
	settings.core.enableLazyLoading = false;
	settings.core.includeNoteBounds = true;
	settings.display.scale = options.scale ?? 0.92;
	settings.display.layoutMode = alphaTab.LayoutMode.Page;

	settings.notation.fingeringMode =
		mode === "grand-staff" ? alphaTab.FingeringMode.ScoreForcePiano : alphaTab.FingeringMode.ScoreDefault;

	settings.notation.elements.set(alphaTab.NotationElement.EffectChordNames, layers.chordSymbols);
	settings.notation.elements.set(alphaTab.NotationElement.EffectFingering, layers.fingerings);
	settings.notation.elements.set(alphaTab.NotationElement.EffectLyrics, layers.lyrics);
	settings.notation.elements.set(alphaTab.NotationElement.ChordDiagrams, false);
	settings.notation.elements.set(alphaTab.NotationElement.ScoreTitle, false);
	settings.notation.elements.set(alphaTab.NotationElement.ScoreArtist, false);
	settings.notation.elements.set(alphaTab.NotationElement.ScoreSubTitle, false);
	settings.notation.elements.set(alphaTab.NotationElement.ScoreAlbum, false);
	settings.notation.elements.set(alphaTab.NotationElement.TrackNames, false);

	applyThemeResources(settings, options.theme ?? "light");

	if (options.focusRange !== undefined && options.focusRange !== null && options.sliceToFocus === true) {
		const startBar = Math.max(1, Math.min(options.focusRange.startBar, options.focusRange.endBar));
		const endBar = Math.max(startBar, Math.max(options.focusRange.startBar, options.focusRange.endBar));
		settings.display.startBar = startBar;
		settings.display.barCount = endBar - startBar + 1;
	}

	return settings;
}

function applyThemeResources(settings: AlphaTabTypes.Settings, theme: ScoreTheme): void {
	const res = settings.display.resources;

	if (theme === "dark") {
		res.mainGlyphColor = alphaTab.model.Color.fromJson("#f4efe6") ?? res.mainGlyphColor;
		res.secondaryGlyphColor = alphaTab.model.Color.fromJson("#b8aea1") ?? res.secondaryGlyphColor;
		res.staffLineColor = alphaTab.model.Color.fromJson("#403830") ?? res.staffLineColor;
		res.barSeparatorColor = alphaTab.model.Color.fromJson("#5a5046") ?? res.barSeparatorColor;
		res.barNumberColor = alphaTab.model.Color.fromJson("#e67e55") ?? res.barNumberColor;
		res.scoreInfoColor = alphaTab.model.Color.fromJson("#f4efe6") ?? res.scoreInfoColor;

		return;
	}

	res.mainGlyphColor = alphaTab.model.Color.fromJson("#1c1915") ?? res.mainGlyphColor;
	res.secondaryGlyphColor = alphaTab.model.Color.fromJson("#5c5449") ?? res.secondaryGlyphColor;
	res.staffLineColor = alphaTab.model.Color.fromJson("#d0c4b2") ?? res.staffLineColor;
	res.barSeparatorColor = alphaTab.model.Color.fromJson("#a79a88") ?? res.barSeparatorColor;
	res.barNumberColor = alphaTab.model.Color.fromJson("#a84420") ?? res.barNumberColor;
	res.scoreInfoColor = alphaTab.model.Color.fromJson("#1c1915") ?? res.scoreInfoColor;
}

function buildRomanNumeralsMap(
	analysis?: FormHarmonicAnalysis,
	explicit?: Readonly<Record<number, readonly string[]>>,
): ReadonlyMap<number, readonly string[]> {
	const result = new Map<number, string[]>();

	if (analysis !== undefined) {
		for (const section of analysis.sections) {
			const spanBars = Math.max(1, section.endBar - section.startBar + 1);

			for (let offset = 0; offset < spanBars; offset += 1) {
				const numeral = section.romanNumerals[offset];

				if (numeral !== undefined && numeral.trim() !== "") {
					const barNum = section.startBar + offset;
					const existing = result.get(barNum) ?? [];
					existing.push(numeral.trim());
					result.set(barNum, existing);
				}
			}
		}
	}

	if (explicit !== undefined) {
		for (const [barKey, numerals] of Object.entries(explicit)) {
			const barNum = Number.parseInt(barKey, 10);

			if (Number.isInteger(barNum) && barNum >= 1) {
				result.set(barNum, [...numerals]);
			}
		}
	}

	return result;
}

function applyModeToScore(score: AlphaTabTypes.model.Score, mode: NotationMode, layers: NotationLayers): void {
	const track = score.tracks[0];
	if (track === undefined) {
		return;
	}

	const tabMode = mode !== "grand-staff" && mode !== "melody";

	for (const staff of track.staves) {
		staff.showTablature = tabMode && layers.tab && staff.isStringed;
		staff.showStandardNotation = layers.standardStaff || !staff.showTablature;
	}
}

function sameTuning(staff: AlphaTabTypes.model.Staff, tuning: readonly number[]): boolean {
	const current = staff.tuning;

	return (
		current.length === tuning.length && current.every((midi, index) => midi === tuning[tuning.length - 1 - index])
	);
}

// Gives the first track strings and frets for `tuning` (open strings' MIDI from the lowest), unless its notes already
// have them for that tuning: a pitch-only transcription then reads as tab, and a score fretted for another tuning is
// fingered again for the one the person plays.
function fretForTuning(
	score: AlphaTabTypes.model.Score,
	tuning: readonly number[],
	settings: AlphaTabTypes.Settings,
): void {
	const staff = score.tracks[0]?.staves[0];

	if (staff === undefined || tuning.length === 0 || sameTuning(staff, tuning)) {
		return;
	}

	const onsets = new Map<number, AlphaTabTypes.model.Note[]>();

	for (const bar of staff.bars) {
		for (const voice of bar.voices) {
			for (const beat of voice.beats) {
				if (beat.notes.length > 0) {
					const start = bar.masterBar.start + beat.playbackStart;
					onsets.set(start, [...(onsets.get(start) ?? []), ...beat.notes]);
				}
			}
		}
	}

	const groups = [...onsets.entries()].sort((a, b) => a[0] - b[0]).map(([, notes]) => notes);

	const positions = fingerPassage(
		groups.map((notes) => notes.map((note) => note.realValue)),
		tuning,
	);

	staff.stringTuning.tunings = [...tuning].reverse();

	groups.forEach((notes, group) => {
		notes.forEach((note, index) => {
			const pos = positions[group]?.[index] ?? null;

			if (pos === null) {
				note.beat.removeNote(note);

				return;
			}

			note.string = tuning.length - pos.string + 1;
			note.fret = pos.fret;
			note.octave = Number.NaN;
			note.tone = Number.NaN;
		});
	});

	for (const bar of staff.bars) {
		for (const voice of bar.voices) {
			for (const beat of voice.beats) {
				beat.noteStringLookup.clear();

				for (const note of beat.notes) {
					beat.noteStringLookup.set(note.string, note);
				}
			}
		}
	}

	score.finish(settings);
}

function localizeScoreChords(score: AlphaTabTypes.model.Score, i18n?: MusicI18nPreferences): void {
	if (i18n === undefined) {
		return;
	}

	for (const track of score.tracks) {
		for (const staff of track.staves) {
			if (staff.chords === null) {
				continue;
			}

			for (const chord of staff.chords.values()) {
				chord.name = formatChordForPreferences(chord.name, i18n);
			}
		}
	}
}

export function loadAlphaTabScore(
	source: string,
	format: ScoreFormat,
	settings: AlphaTabTypes.Settings = new alphaTab.Settings(),
): AlphaTabTypes.model.Score {
	if (format === "alphatex") {
		return alphaTab.importer.ScoreLoader.loadAlphaTex(source, settings);
	}

	const bytes = new TextEncoder().encode(source);

	return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
}

export function extractScoreSummary(
	score: AlphaTabTypes.model.Score,
	format: ScoreFormat,
	options?: {
		readonly i18n?: MusicI18nPreferences;
		readonly analysis?: FormHarmonicAnalysis;
		readonly romanNumeralsByBar?: Readonly<Record<number, readonly string[]>>;
		readonly trackIndex?: number;
	},
): ParsedScoreSummary {
	const trackIndex = options?.trackIndex ?? 0;
	const track = score.tracks[trackIndex] ?? score.tracks[0];
	const romanMap = buildRomanNumeralsMap(options?.analysis, options?.romanNumeralsByBar);
	const firstMasterBar = score.masterBars[0];
	const beatsPerBar = firstMasterBar !== undefined ? firstMasterBar.timeSignatureNumerator : 4;
	const bars: BarAnnotation[] = [];

	for (let barIdx = 0; barIdx < score.masterBars.length; barIdx += 1) {
		const barNumber = barIdx + 1;
		const rawChords: string[] = [];
		const formattedChords: string[] = [];
		const fingerings: NoteFingeringAnnotation[] = [];
		const lyrics: string[] = [];

		if (track !== undefined) {
			for (const staff of track.staves) {
				const bar = staff.bars[barIdx];
				if (bar === undefined) {
					continue;
				}

				for (const voice of bar.voices) {
					for (const beat of voice.beats) {
						if (beat.chord !== null && beat.chord.name.trim() !== "") {
							const raw = beat.chord.name.trim();
							rawChords.push(raw);
							formattedChords.push(formatChordForPreferences(raw, options?.i18n));
						}

						if (staff.lyrics !== null) {
							for (const verse of staff.lyrics) {
								const syllable = verse.getSyllableAt(beat).trim();

								if (syllable !== "") {
									lyrics.push(syllable);
								}
							}
						}

						for (const note of beat.notes) {
							const lf = LEFT_HAND_LABELS[note.leftHandFinger];
							const rf = RIGHT_HAND_LABELS[note.rightHandFinger];

							if (lf !== undefined || rf !== undefined) {
								fingerings.push({
									...(lf !== undefined ? { leftHand: lf } : {}),
									...(rf !== undefined ? { rightHand: rf } : {}),
								});
							}
						}
					}
				}
			}
		}

		bars.push({
			barNumber,
			chords: formattedChords,
			rawChords,
			romanNumerals: romanMap.get(barNumber) ?? [],
			fingerings,
			lyrics,
		});
	}

	return {
		title: score.title,
		artist: score.artist,
		tempo: score.tempo > 0 ? score.tempo : 120,
		beatsPerBar: beatsPerBar > 0 ? beatsPerBar : 4,
		barCount: score.masterBars.length,
		trackCount: score.tracks.length,
		staffCount: track !== undefined ? track.staves.length : 0,
		format,
		bars,
	};
}

function extractBarBounds(boundsLookup: AlphaTabTypes.rendering.BoundsLookup | null): readonly BarBounds[] {
	if (boundsLookup === null) {
		return [];
	}

	const result: BarBounds[] = [];

	for (const system of boundsLookup.staffSystems) {
		for (const masterBar of system.bars) {
			const barNumber = masterBar.index + 1;
			const beats: BeatBounds[] = [];
			const firstBarBounds = masterBar.bars[0];

			if (firstBarBounds !== undefined) {
				for (let beatIdx = 0; beatIdx < firstBarBounds.beats.length; beatIdx += 1) {
					const beatBound = firstBarBounds.beats[beatIdx];
					if (beatBound === undefined) {
						continue;
					}

					beats.push({
						barNumber,
						beatIndex: beatIdx,
						beatNumber: beatIdx + 1,
						x: beatBound.realBounds.x,
						y: beatBound.realBounds.y,
						width: beatBound.realBounds.w,
						height: beatBound.realBounds.h,
					});
				}
			}

			result.push({
				barNumber,
				x: masterBar.realBounds.x,
				y: masterBar.realBounds.y,
				width: masterBar.realBounds.w,
				height: masterBar.realBounds.h,
				beats,
			});
		}
	}

	result.sort((a, b) => a.barNumber - b.barNumber);

	return result;
}

export function renderScoreSvg(source: string, format: ScoreFormat, options: RenderScoreOptions = {}): RenderedScore {
	const mode = options.mode ?? "standard";
	const layers = mergeNotationLayers(mode, options.layers);
	const settings = buildSettings(mode, layers, options);
	const score = loadAlphaTabScore(source, format, settings);

	if (options.tuning !== undefined) {
		fretForTuning(score, options.tuning, settings);
	}

	const summary = extractScoreSummary(score, format, {
		...(options.i18n !== undefined ? { i18n: options.i18n } : {}),
		...(options.analysis !== undefined ? { analysis: options.analysis } : {}),
		...(options.romanNumeralsByBar !== undefined ? { romanNumeralsByBar: options.romanNumeralsByBar } : {}),
		...(options.trackIndex !== undefined ? { trackIndex: options.trackIndex } : {}),
	});

	localizeScoreChords(score, options.i18n);
	applyModeToScore(score, mode, layers);

	const renderer = new alphaTab.rendering.ScoreRenderer(settings);
	const chunks: RenderedScoreChunk[] = [];
	let totalWidth = options.width ?? 780;
	let totalHeight = 0;

	renderer.partialRenderFinished.on((partial) => {
		if (typeof partial.renderResult === "string" && partial.renderResult !== "") {
			chunks.push({
				x: partial.x,
				y: partial.y,
				width: partial.width,
				height: partial.height,
				svg: partial.renderResult,
			});
		}
	});

	renderer.renderFinished.on((finished) => {
		totalWidth = finished.totalWidth;
		totalHeight = finished.totalHeight;
	});

	renderer.width = Math.max(320, options.width ?? 780);
	const trackIdx = options.trackIndex ?? 0;
	renderer.renderScore(score, [trackIdx]);

	const barBounds = extractBarBounds(renderer.boundsLookup);
	const firstVisible = barBounds[0]?.barNumber ?? 1;
	const lastVisible = barBounds.at(-1)?.barNumber ?? summary.barCount;

	return {
		summary,
		totalWidth,
		totalHeight,
		chunks,
		barBounds,
		visibleStartBar: firstVisible,
		visibleEndBar: lastVisible,
		layers,
		mode,
		tabAvailable: score.tracks[0]?.staves[0]?.isStringed === true && mode !== "grand-staff" && mode !== "melody",
	};
}

export function hitTestBarBeat(
	barBounds: readonly BarBounds[],
	x: number,
	y: number,
): { readonly barNumber: number; readonly beatNumber: number } | null {
	for (const bar of barBounds) {
		const inX = x >= bar.x && x <= bar.x + bar.width;
		const inY = y >= bar.y && y <= bar.y + bar.height;

		if (inX && inY) {
			for (const beat of bar.beats) {
				if (x >= beat.x && x <= beat.x + beat.width) {
					return { barNumber: bar.barNumber, beatNumber: beat.beatNumber };
				}
			}

			return { barNumber: bar.barNumber, beatNumber: 1 };
		}
	}

	return null;
}

const TICKS_PER_QUARTER = 960;

export function scoreNoteEvents(source: string, format: ScoreFormat, tuning?: readonly number[]): ScoreNoteEvents {
	const settings = new alphaTab.Settings();
	const score = loadAlphaTabScore(source, format, settings);

	if (tuning !== undefined) {
		fretForTuning(score, tuning, settings);
	}

	const tempo = score.tempo > 0 ? score.tempo : 120;
	const secPerTick = 60 / tempo / TICKS_PER_QUARTER;
	const events: ScoreNoteEvent[] = [];
	const staff = score.tracks[0]?.staves[0];
	const stringCount = staff?.tuning.length ?? 0;

	for (const bar of staff?.bars ?? []) {
		const barStart = bar.masterBar.start;

		for (const beat of bar.voices[0]?.beats ?? []) {
			if (beat.isRest || beat.notes.length === 0) {
				continue;
			}

			events.push({
				timeSec: (barStart + beat.playbackStart) * secPerTick,
				durationSec: Math.max(0.05, beat.playbackDuration * secPerTick),
				notes: beat.notes.map((note) => ({
					midi: note.realValue,
					...(note.isStringed ? { string: stringCount - note.string + 1, fret: note.fret } : {}),
				})),
			});
		}
	}

	const beatsPerBar = score.masterBars[0]?.timeSignatureNumerator ?? 4;

	return {
		tempo,
		beatsPerBar: beatsPerBar > 0 ? beatsPerBar : 4,
		barCount: score.masterBars.length,
		stringCount,
		events,
	};
}

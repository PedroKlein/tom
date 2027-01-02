import type { CompositionAuthorship } from "./authorship.ts";
import { assertHumanCompositionAuthorship, assertNoAiCompositionFields } from "./authorship.ts";
import {
	DomainValidationError,
	expectArray,
	expectBoolean,
	expectEnum,
	expectIsoDateString,
	expectNumber,
	expectOptionalBoolean,
	expectOptionalIsoDateString,
	expectOptionalNumber,
	expectOptionalString,
	expectRecord,
	expectString,
	expectStringArray,
	expectStringRecord,
} from "./validate.ts";

export interface FormAnalysisSection {
	readonly label: string;
	readonly startBar: number;
	readonly endBar: number;
	readonly romanNumerals: readonly string[];
	readonly notes?: string;
}

export interface ModulationAnnotation {
	readonly bar: number;
	readonly fromKey: string;
	readonly toKey: string;
	readonly pivot?: string;
	readonly notes?: string;
}

export interface VoiceLeadingAnnotation {
	readonly startBar: number;
	readonly endBar?: number;
	readonly description: string;
	readonly voices?: readonly string[];
}

export interface FormHarmonicAnalysis {
	readonly form: string;
	readonly keyCenter: string;
	readonly sections: readonly FormAnalysisSection[];
	readonly modulations: readonly ModulationAnnotation[];
	readonly voiceLeading: readonly VoiceLeadingAnnotation[];
}

export function parseFormHarmonicAnalysis(value: unknown, field = "analysis"): FormHarmonicAnalysis {
	const record = expectRecord(value, field);
	const form = expectString(record["form"], `${field}.form`);
	const keyCenter = expectString(record["keyCenter"], `${field}.keyCenter`);

	const sections = expectArray(record["sections"], `${field}.sections`, (item, itemField) => {
		const rec = expectRecord(item, itemField);
		const startBar = expectNumber(rec["startBar"], `${itemField}.startBar`, { integer: true, min: 1 });
		const endBar = expectNumber(rec["endBar"], `${itemField}.endBar`, { integer: true, min: startBar });
		const notes = expectOptionalString(rec["notes"], `${itemField}.notes`);

		return {
			label: expectString(rec["label"], `${itemField}.label`),
			startBar,
			endBar,
			romanNumerals: expectStringArray(rec["romanNumerals"], `${itemField}.romanNumerals`),
			...(notes !== undefined ? { notes } : {}),
		};
	});

	const modulations = expectArray(record["modulations"], `${field}.modulations`, (item, itemField) => {
		const rec = expectRecord(item, itemField);
		const pivot = expectOptionalString(rec["pivot"], `${itemField}.pivot`);
		const notes = expectOptionalString(rec["notes"], `${itemField}.notes`);

		return {
			bar: expectNumber(rec["bar"], `${itemField}.bar`, { integer: true, min: 1 }),
			fromKey: expectString(rec["fromKey"], `${itemField}.fromKey`),
			toKey: expectString(rec["toKey"], `${itemField}.toKey`),
			...(pivot !== undefined ? { pivot } : {}),
			...(notes !== undefined ? { notes } : {}),
		};
	});

	const voiceLeading = expectArray(record["voiceLeading"], `${field}.voiceLeading`, (item, itemField) => {
		const rec = expectRecord(item, itemField);
		const startBar = expectNumber(rec["startBar"], `${itemField}.startBar`, { integer: true, min: 1 });
		const endBar = expectOptionalNumber(rec["endBar"], `${itemField}.endBar`, { integer: true, min: startBar });

		const voices = rec["voices"] !== undefined ? expectStringArray(rec["voices"], `${itemField}.voices`) : undefined;

		return {
			startBar,
			...(endBar !== undefined ? { endBar } : {}),
			description: expectString(rec["description"], `${itemField}.description`),
			...(voices !== undefined ? { voices } : {}),
		};
	});

	return { form, keyCenter, sections, modulations, voiceLeading };
}

export const INSTRUMENT_FAMILIES = [
	"guitar",
	"piano",
	"vocal",
	"bass",
	"percussion",
	"strings",
	"winds",
	"other",
] as const;

export type InstrumentFamily = (typeof INSTRUMENT_FAMILIES)[number];

export const STAGE_NOTATION_LAYERS = ["standard", "tab", "chords", "roman-numerals", "fingerings", "lyrics"] as const;

export type StageNotationLayer = (typeof STAGE_NOTATION_LAYERS)[number];

export interface PitchRange {
	readonly low: string;
	readonly high: string;
}

export interface InstrumentBindings {
	readonly midiInputName?: string;
	readonly midiChannel?: number;
	readonly micInputName?: string;
}

export interface Instrument {
	readonly id: string;
	readonly name: string;
	readonly family: InstrumentFamily;
	readonly tuning?: string;
	readonly strings?: readonly string[];
	readonly range?: PitchRange;
	readonly comfortRange?: PitchRange;
	readonly bindings: InstrumentBindings;
	readonly defaultStageLayers: readonly StageNotationLayer[];
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

function parseOptionalPitchRange(value: unknown, field: string): PitchRange | undefined {
	if (value === undefined) {
		return undefined;
	}

	const rec = expectRecord(value, field);

	return {
		low: expectString(rec["low"], `${field}.low`),
		high: expectString(rec["high"], `${field}.high`),
	};
}

export function parseInstrument(value: unknown, field = "instrument"): Instrument {
	const rec = expectRecord(value, field);
	const bindingsRec = expectRecord(rec["bindings"], `${field}.bindings`);
	const midiInputName = expectOptionalString(bindingsRec["midiInputName"], `${field}.bindings.midiInputName`);

	const midiChannel = expectOptionalNumber(bindingsRec["midiChannel"], `${field}.bindings.midiChannel`, {
		integer: true,
		min: 1,
		max: 16,
	});

	const micInputName = expectOptionalString(bindingsRec["micInputName"], `${field}.bindings.micInputName`);
	const tuning = expectOptionalString(rec["tuning"], `${field}.tuning`);
	const strings = rec["strings"] !== undefined ? expectStringArray(rec["strings"], `${field}.strings`) : undefined;
	const range = parseOptionalPitchRange(rec["range"], `${field}.range`);
	const comfortRange = parseOptionalPitchRange(rec["comfortRange"], `${field}.comfortRange`);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		name: expectString(rec["name"], `${field}.name`),
		family: expectEnum(rec["family"], INSTRUMENT_FAMILIES, `${field}.family`),
		...(tuning !== undefined ? { tuning } : {}),
		...(strings !== undefined ? { strings } : {}),
		...(range !== undefined ? { range } : {}),
		...(comfortRange !== undefined ? { comfortRange } : {}),
		bindings: {
			...(midiInputName !== undefined ? { midiInputName } : {}),
			...(midiChannel !== undefined ? { midiChannel } : {}),
			...(micInputName !== undefined ? { micInputName } : {}),
		},
		defaultStageLayers: expectArray(rec["defaultStageLayers"], `${field}.defaultStageLayers`, (item, itemField) =>
			expectEnum(item, STAGE_NOTATION_LAYERS, itemField),
		),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export const SONG_STATES = ["want-to-learn", "practicing", "playable", "rusty"] as const;
export type SongState = (typeof SONG_STATES)[number];

export const SCORE_FORMATS = ["alphatex", "musicxml"] as const;
export type ScoreFormat = (typeof SCORE_FORMATS)[number];

export interface SongBpmRecord {
	readonly date: string;
	readonly bpm: number;
	readonly notes?: string;
}

export interface SongSection {
	readonly id: string;
	readonly label: string;
	readonly startSec: number;
	readonly endSec: number;
	readonly startBar?: number;
	readonly endBar?: number;
}

export interface ScoreSyncPoint {
	readonly bar: number;
	readonly beat?: number;
	readonly timeSec: number;
}

export interface SongScoreMetadata {
	readonly format: ScoreFormat;
	readonly fileName: string;
	readonly syncPoints: readonly ScoreSyncPoint[];
}

export interface SongMedia {
	readonly sourceKey: string;
	readonly audioPath: string;
	readonly videoPath?: string;
	readonly stems?: Readonly<Record<string, string>>;
	readonly stemBackend?: string;
	readonly beatsPath?: string;
	/** The tuning is standard by assumption: nothing in the recording told it. */
	readonly tuningUncertain?: boolean;
	readonly transcriptionUnavailable?: string;
	readonly learnedAt: string;
}

export interface SongFocusClip {
	readonly id: string;
	readonly label: string;
	readonly startBar: number;
	readonly endBar: number;
	readonly targetBpm?: number;
	readonly notes?: string;
}

export interface Song {
	readonly id: string;
	readonly title: string;
	readonly artist: string;
	readonly instrumentIds: readonly string[];
	readonly genreIds: readonly string[];
	readonly state: SongState;
	readonly key: string;
	readonly tuning?: string;
	readonly capo?: number;
	readonly bpmTarget?: number;
	readonly bpmCurrent?: number;
	readonly bpmHistory: readonly SongBpmRecord[];
	readonly sourceUrl?: string;
	readonly sections: readonly SongSection[];
	readonly score?: SongScoreMetadata;
	readonly media?: SongMedia;
	readonly focusClips: readonly SongFocusClip[];
	readonly verifiedBars: readonly number[];
	readonly analysis?: FormHarmonicAnalysis;
	readonly lastPracticedAt?: string;
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

function parseOptionalSongScore(value: unknown, field: string): SongScoreMetadata | undefined {
	if (value === undefined) {
		return undefined;
	}

	const rec = expectRecord(value, field);

	return {
		format: expectEnum(rec["format"], SCORE_FORMATS, `${field}.format`),
		fileName: expectString(rec["fileName"], `${field}.fileName`),
		syncPoints: expectArray(rec["syncPoints"], `${field}.syncPoints`, (item, itemField) => {
			const sp = expectRecord(item, itemField);
			const beat = expectOptionalNumber(sp["beat"], `${itemField}.beat`, { min: 1 });

			return {
				bar: expectNumber(sp["bar"], `${itemField}.bar`, { integer: true, min: 1 }),
				...(beat !== undefined ? { beat } : {}),
				timeSec: expectNumber(sp["timeSec"], `${itemField}.timeSec`, { min: 0 }),
			};
		}),
	};
}

function parseOptionalSongMedia(value: unknown, field: string): SongMedia | undefined {
	if (value === undefined) {
		return undefined;
	}

	const rec = expectRecord(value, field);
	const videoPath = expectOptionalString(rec["videoPath"], `${field}.videoPath`);
	const stems = rec["stems"] === undefined ? undefined : expectStringRecord(rec["stems"], `${field}.stems`);
	const stemBackend = expectOptionalString(rec["stemBackend"], `${field}.stemBackend`);
	const beatsPath = expectOptionalString(rec["beatsPath"], `${field}.beatsPath`);
	const tuningUncertain = expectOptionalBoolean(rec["tuningUncertain"], `${field}.tuningUncertain`);

	const transcriptionUnavailable = expectOptionalString(
		rec["transcriptionUnavailable"],
		`${field}.transcriptionUnavailable`,
	);

	return {
		sourceKey: expectString(rec["sourceKey"], `${field}.sourceKey`),
		audioPath: expectString(rec["audioPath"], `${field}.audioPath`),
		...(videoPath !== undefined ? { videoPath } : {}),
		...(stems !== undefined ? { stems } : {}),
		...(stemBackend !== undefined ? { stemBackend } : {}),
		...(beatsPath !== undefined ? { beatsPath } : {}),
		...(tuningUncertain === true ? { tuningUncertain } : {}),
		...(transcriptionUnavailable !== undefined ? { transcriptionUnavailable } : {}),
		learnedAt: expectIsoDateString(rec["learnedAt"], `${field}.learnedAt`),
	};
}

export function parseSong(value: unknown, field = "song"): Song {
	const rec = expectRecord(value, field);
	const tuning = expectOptionalString(rec["tuning"], `${field}.tuning`);
	const capo = expectOptionalNumber(rec["capo"], `${field}.capo`, { integer: true, min: 0, max: 24 });
	const bpmTarget = expectOptionalNumber(rec["bpmTarget"], `${field}.bpmTarget`, { min: 1, max: 400 });
	const bpmCurrent = expectOptionalNumber(rec["bpmCurrent"], `${field}.bpmCurrent`, { min: 1, max: 400 });
	const sourceUrl = expectOptionalString(rec["sourceUrl"], `${field}.sourceUrl`);
	const score = parseOptionalSongScore(rec["score"], `${field}.score`);
	const media = parseOptionalSongMedia(rec["media"], `${field}.media`);

	const analysis =
		rec["analysis"] !== undefined ? parseFormHarmonicAnalysis(rec["analysis"], `${field}.analysis`) : undefined;

	const lastPracticedAt = expectOptionalIsoDateString(rec["lastPracticedAt"], `${field}.lastPracticedAt`);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		title: expectString(rec["title"], `${field}.title`),
		artist: expectString(rec["artist"], `${field}.artist`),
		instrumentIds: expectStringArray(rec["instrumentIds"], `${field}.instrumentIds`),
		genreIds: expectStringArray(rec["genreIds"], `${field}.genreIds`),
		state: expectEnum(rec["state"], SONG_STATES, `${field}.state`),
		key: expectString(rec["key"], `${field}.key`),
		...(tuning !== undefined ? { tuning } : {}),
		...(capo !== undefined ? { capo } : {}),
		...(bpmTarget !== undefined ? { bpmTarget } : {}),
		...(bpmCurrent !== undefined ? { bpmCurrent } : {}),
		bpmHistory: expectArray(rec["bpmHistory"], `${field}.bpmHistory`, (item, itemField) => {
			const entry = expectRecord(item, itemField);
			const entryNotes = expectOptionalString(entry["notes"], `${itemField}.notes`);

			return {
				date: expectIsoDateString(entry["date"], `${itemField}.date`),
				bpm: expectNumber(entry["bpm"], `${itemField}.bpm`, { min: 1, max: 400 }),
				...(entryNotes !== undefined ? { notes: entryNotes } : {}),
			};
		}),
		...(sourceUrl !== undefined ? { sourceUrl } : {}),
		sections: expectArray(rec["sections"], `${field}.sections`, (item, itemField) => {
			const sec = expectRecord(item, itemField);
			const startSec = expectNumber(sec["startSec"], `${itemField}.startSec`, { min: 0 });
			const endSec = expectNumber(sec["endSec"], `${itemField}.endSec`, { min: startSec });
			const startBar = expectOptionalNumber(sec["startBar"], `${itemField}.startBar`, { integer: true, min: 1 });

			const endBar = expectOptionalNumber(sec["endBar"], `${itemField}.endBar`, {
				integer: true,
				min: startBar ?? 1,
			});

			return {
				id: expectString(sec["id"], `${itemField}.id`),
				label: expectString(sec["label"], `${itemField}.label`),
				startSec,
				endSec,
				...(startBar !== undefined ? { startBar } : {}),
				...(endBar !== undefined ? { endBar } : {}),
			};
		}),
		...(score !== undefined ? { score } : {}),
		...(media !== undefined ? { media } : {}),
		focusClips: expectArray(rec["focusClips"], `${field}.focusClips`, (item, itemField) => {
			const clip = expectRecord(item, itemField);
			const startBar = expectNumber(clip["startBar"], `${itemField}.startBar`, { integer: true, min: 1 });
			const endBar = expectNumber(clip["endBar"], `${itemField}.endBar`, { integer: true, min: startBar });
			const targetBpm = expectOptionalNumber(clip["targetBpm"], `${itemField}.targetBpm`, { min: 1, max: 400 });
			const clipNotes = expectOptionalString(clip["notes"], `${itemField}.notes`);

			return {
				id: expectString(clip["id"], `${itemField}.id`),
				label: expectString(clip["label"], `${itemField}.label`),
				startBar,
				endBar,
				...(targetBpm !== undefined ? { targetBpm } : {}),
				...(clipNotes !== undefined ? { notes: clipNotes } : {}),
			};
		}),
		verifiedBars: expectArray(rec["verifiedBars"], `${field}.verifiedBars`, (item, itemField) =>
			expectNumber(item, itemField, { integer: true, min: 1 }),
		),
		...(analysis !== undefined ? { analysis } : {}),
		...(lastPracticedAt !== undefined ? { lastPracticedAt } : {}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export interface CompositionVersion {
	readonly version: number;
	readonly createdAt: string;
	readonly authorship: CompositionAuthorship;
	readonly lyrics: string;
	readonly lyricsFile: string;
	readonly chordNotes?: string;
	readonly melodyNotes?: string;
	readonly notes?: string;
}

export interface CompositionTake {
	readonly id: string;
	readonly recordedAt: string;
	readonly recordingPath: string;
	readonly durationSec?: number;
	readonly notes?: string;
}

export interface CompositionMixBounce {
	readonly id: string;
	readonly createdAt: string;
	readonly bouncePath: string;
	readonly mixReportId?: string;
	readonly notes?: string;
}

export interface CompositionStudyQuestion {
	readonly id: string;
	readonly question: string;
	readonly skillId?: string;
	readonly sessionId?: string;
	readonly resolved: boolean;
	readonly createdAt: string;
}

export interface Composition {
	readonly id: string;
	readonly title: string;
	readonly intention: string;
	readonly instrumentIds: readonly string[];
	readonly key: string;
	readonly meter: string;
	readonly bpm: number;
	readonly originalVersion: CompositionVersion;
	readonly versions: readonly CompositionVersion[];
	readonly takes: readonly CompositionTake[];
	readonly mixBounces: readonly CompositionMixBounce[];
	readonly analysis?: FormHarmonicAnalysis;
	readonly studyQuestions: readonly CompositionStudyQuestion[];
	readonly createdAt: string;
	readonly updatedAt: string;
}

function parseCompositionVersion(
	value: unknown,
	field: string,
	knownTakeIds: ReadonlySet<string>,
	expectedVersion?: number,
): CompositionVersion {
	const rec = expectRecord(value, field);
	assertNoAiCompositionFields(rec, field);

	const version = expectNumber(rec["version"], `${field}.version`, { integer: true, min: 1 });

	if (expectedVersion !== undefined && version !== expectedVersion) {
		throw new DomainValidationError(`${field}.version`, `expected version ${String(expectedVersion)}`);
	}

	const authorship = assertHumanCompositionAuthorship(rec["authorship"], `${field}.authorship`, { knownTakeIds });
	const expectedLyricsFile = `lyrics-v${String(version)}.md`;

	const lyricsFile =
		rec["lyricsFile"] !== undefined ? expectString(rec["lyricsFile"], `${field}.lyricsFile`) : expectedLyricsFile;

	if (lyricsFile !== expectedLyricsFile) {
		throw new DomainValidationError(`${field}.lyricsFile`, `expected "${expectedLyricsFile}"`);
	}

	const chordNotes = expectOptionalString(rec["chordNotes"], `${field}.chordNotes`, { allowEmpty: true });
	const melodyNotes = expectOptionalString(rec["melodyNotes"], `${field}.melodyNotes`, { allowEmpty: true });
	const notes = expectOptionalString(rec["notes"], `${field}.notes`, { allowEmpty: true });

	return {
		version,
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		authorship,
		lyrics: expectString(rec["lyrics"], `${field}.lyrics`, { allowEmpty: true }),
		lyricsFile,
		...(chordNotes !== undefined ? { chordNotes } : {}),
		...(melodyNotes !== undefined ? { melodyNotes } : {}),
		...(notes !== undefined ? { notes } : {}),
	};
}

export function parseComposition(value: unknown, field = "composition"): Composition {
	const rec = expectRecord(value, field);
	assertNoAiCompositionFields(rec, field);

	const takes = expectArray(rec["takes"], `${field}.takes`, (item, itemField) => {
		const take = expectRecord(item, itemField);
		const durationSec = expectOptionalNumber(take["durationSec"], `${itemField}.durationSec`, { min: 0 });
		const takeNotes = expectOptionalString(take["notes"], `${itemField}.notes`);

		return {
			id: expectString(take["id"], `${itemField}.id`),
			recordedAt: expectIsoDateString(take["recordedAt"], `${itemField}.recordedAt`),
			recordingPath: expectString(take["recordingPath"], `${itemField}.recordingPath`),
			...(durationSec !== undefined ? { durationSec } : {}),
			...(takeNotes !== undefined ? { notes: takeNotes } : {}),
		};
	});

	const knownTakeIds = new Set(takes.map((take) => take.id));

	const originalVersion = parseCompositionVersion(rec["originalVersion"], `${field}.originalVersion`, knownTakeIds, 1);

	const seenVersions = new Set<number>([1]);

	const versions = expectArray(rec["versions"], `${field}.versions`, (item, itemField) => {
		const parsed = parseCompositionVersion(item, itemField, knownTakeIds);

		if (parsed.version < 2) {
			throw new DomainValidationError(`${itemField}.version`, "subsequent versions must have version >= 2");
		}

		if (seenVersions.has(parsed.version)) {
			throw new DomainValidationError(`${itemField}.version`, `duplicate version ${String(parsed.version)}`);
		}

		seenVersions.add(parsed.version);

		return parsed;
	});

	const mixBounces = expectArray(rec["mixBounces"], `${field}.mixBounces`, (item, itemField) => {
		const bounce = expectRecord(item, itemField);
		const mixReportId = expectOptionalString(bounce["mixReportId"], `${itemField}.mixReportId`);
		const bounceNotes = expectOptionalString(bounce["notes"], `${itemField}.notes`);

		return {
			id: expectString(bounce["id"], `${itemField}.id`),
			createdAt: expectIsoDateString(bounce["createdAt"], `${itemField}.createdAt`),
			bouncePath: expectString(bounce["bouncePath"], `${itemField}.bouncePath`),
			...(mixReportId !== undefined ? { mixReportId } : {}),
			...(bounceNotes !== undefined ? { notes: bounceNotes } : {}),
		};
	});

	const analysis =
		rec["analysis"] !== undefined ? parseFormHarmonicAnalysis(rec["analysis"], `${field}.analysis`) : undefined;

	const studyQuestions = expectArray(rec["studyQuestions"], `${field}.studyQuestions`, (item, itemField) => {
		const sq = expectRecord(item, itemField);
		const skillId = expectOptionalString(sq["skillId"], `${itemField}.skillId`);
		const sessionId = expectOptionalString(sq["sessionId"], `${itemField}.sessionId`);

		return {
			id: expectString(sq["id"], `${itemField}.id`),
			question: expectString(sq["question"], `${itemField}.question`),
			...(skillId !== undefined ? { skillId } : {}),
			...(sessionId !== undefined ? { sessionId } : {}),
			resolved: expectBoolean(sq["resolved"], `${itemField}.resolved`),
			createdAt: expectIsoDateString(sq["createdAt"], `${itemField}.createdAt`),
		};
	});

	return {
		id: expectString(rec["id"], `${field}.id`),
		title: expectString(rec["title"], `${field}.title`),
		intention: expectString(rec["intention"], `${field}.intention`, { allowEmpty: true }),
		instrumentIds: expectStringArray(rec["instrumentIds"], `${field}.instrumentIds`),
		key: expectString(rec["key"], `${field}.key`),
		meter: expectString(rec["meter"], `${field}.meter`),
		bpm: expectNumber(rec["bpm"], `${field}.bpm`, { min: 1, max: 400 }),
		originalVersion,
		versions,
		takes,
		mixBounces,
		...(analysis !== undefined ? { analysis } : {}),
		studyQuestions,
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export const DRILL_CATEGORIES = [
	"scale",
	"arpeggio",
	"etude",
	"sight-reading",
	"vocal-warmup",
	"technique",
	"other",
] as const;

export type DrillCategory = (typeof DRILL_CATEGORIES)[number];

export interface TempoLadderConfig {
	readonly startBpm: number;
	readonly targetBpm: number;
	readonly stepBpm: number;
	readonly repsPerStep: number;
}

export interface DrillRepEntry {
	readonly date: string;
	readonly key?: string;
	readonly bpm: number;
	readonly reps: number;
	readonly clean: boolean;
	readonly notes?: string;
}

export interface Drill {
	readonly id: string;
	readonly title: string;
	readonly category: DrillCategory;
	readonly instrumentIds: readonly string[];
	readonly cycle12Keys: boolean;
	readonly completedKeys: readonly string[];
	readonly tempoLadder?: TempoLadderConfig;
	readonly repHistory: readonly DrillRepEntry[];
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

function parseOptionalTempoLadder(value: unknown, field: string): TempoLadderConfig | undefined {
	if (value === undefined) {
		return undefined;
	}

	const rec = expectRecord(value, field);
	const startBpm = expectNumber(rec["startBpm"], `${field}.startBpm`, { min: 1, max: 400 });
	const targetBpm = expectNumber(rec["targetBpm"], `${field}.targetBpm`, { min: startBpm, max: 400 });

	return {
		startBpm,
		targetBpm,
		stepBpm: expectNumber(rec["stepBpm"], `${field}.stepBpm`, { min: 1, max: 100 }),
		repsPerStep: expectNumber(rec["repsPerStep"], `${field}.repsPerStep`, { integer: true, min: 1 }),
	};
}

export function parseDrill(value: unknown, field = "drill"): Drill {
	const rec = expectRecord(value, field);
	const tempoLadder = parseOptionalTempoLadder(rec["tempoLadder"], `${field}.tempoLadder`);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		title: expectString(rec["title"], `${field}.title`),
		category: expectEnum(rec["category"], DRILL_CATEGORIES, `${field}.category`),
		instrumentIds: expectStringArray(rec["instrumentIds"], `${field}.instrumentIds`),
		cycle12Keys: expectBoolean(rec["cycle12Keys"], `${field}.cycle12Keys`),
		completedKeys: expectStringArray(rec["completedKeys"], `${field}.completedKeys`),
		...(tempoLadder !== undefined ? { tempoLadder } : {}),
		repHistory: expectArray(rec["repHistory"], `${field}.repHistory`, (item, itemField) => {
			const entry = expectRecord(item, itemField);
			const key = expectOptionalString(entry["key"], `${itemField}.key`);
			const entryNotes = expectOptionalString(entry["notes"], `${itemField}.notes`);

			return {
				date: expectIsoDateString(entry["date"], `${itemField}.date`),
				...(key !== undefined ? { key } : {}),
				bpm: expectNumber(entry["bpm"], `${itemField}.bpm`, { min: 1, max: 400 }),
				reps: expectNumber(entry["reps"], `${itemField}.reps`, { integer: true, min: 1 }),
				clean: expectBoolean(entry["clean"], `${itemField}.clean`),
				...(entryNotes !== undefined ? { notes: entryNotes } : {}),
			};
		}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export const EAR_DRILL_KINDS = [
	"scale-degrees",
	"intervals",
	"chord-qualities",
	"inversions",
	"progressions",
	"rhythmic-dictation",
	"eq-frequency",
	"by-ear-snippet",
] as const;

export type EarDrillKind = (typeof EAR_DRILL_KINDS)[number];

export interface EarDrillAttempt {
	readonly date: string;
	readonly score: number;
	readonly total: number;
	readonly notes?: string;
}

export interface EarDrill {
	readonly id: string;
	readonly title: string;
	readonly kind: EarDrillKind;
	readonly key?: string;
	readonly sourceUrl?: string;
	readonly snippetBars?: number;
	readonly targetFrequenciesHz?: readonly number[];
	readonly history: readonly EarDrillAttempt[];
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export function parseEarDrill(value: unknown, field = "earDrill"): EarDrill {
	const rec = expectRecord(value, field);
	const key = expectOptionalString(rec["key"], `${field}.key`);
	const sourceUrl = expectOptionalString(rec["sourceUrl"], `${field}.sourceUrl`);
	const snippetBars = expectOptionalNumber(rec["snippetBars"], `${field}.snippetBars`, { integer: true, min: 1 });

	const targetFrequenciesHz =
		rec["targetFrequenciesHz"] !== undefined
			? expectArray(rec["targetFrequenciesHz"], `${field}.targetFrequenciesHz`, (item, itemField) =>
					expectNumber(item, itemField, { min: 20, max: 20000 }),
				)
			: undefined;

	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		title: expectString(rec["title"], `${field}.title`),
		kind: expectEnum(rec["kind"], EAR_DRILL_KINDS, `${field}.kind`),
		...(key !== undefined ? { key } : {}),
		...(sourceUrl !== undefined ? { sourceUrl } : {}),
		...(snippetBars !== undefined ? { snippetBars } : {}),
		...(targetFrequenciesHz !== undefined ? { targetFrequenciesHz } : {}),
		history: expectArray(rec["history"], `${field}.history`, (item, itemField) => {
			const attempt = expectRecord(item, itemField);
			const total = expectNumber(attempt["total"], `${itemField}.total`, { integer: true, min: 1 });
			const score = expectNumber(attempt["score"], `${itemField}.score`, { integer: true, min: 0, max: total });
			const attemptNotes = expectOptionalString(attempt["notes"], `${itemField}.notes`);

			return {
				date: expectIsoDateString(attempt["date"], `${itemField}.date`),
				score,
				total,
				...(attemptNotes !== undefined ? { notes: attemptNotes } : {}),
			};
		}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export interface Motif {
	readonly id: string;
	readonly title: string;
	readonly instrumentIds: readonly string[];
	readonly genreIds: readonly string[];
	readonly originalKey: string;
	readonly harmonicContext: string;
	readonly practicedKeys: readonly string[];
	readonly notation?: string;
	readonly sourceReferenceId?: string;
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export function parseMotif(value: unknown, field = "motif"): Motif {
	const rec = expectRecord(value, field);
	const notation = expectOptionalString(rec["notation"], `${field}.notation`);
	const sourceReferenceId = expectOptionalString(rec["sourceReferenceId"], `${field}.sourceReferenceId`);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		title: expectString(rec["title"], `${field}.title`),
		instrumentIds: expectStringArray(rec["instrumentIds"], `${field}.instrumentIds`),
		genreIds: expectStringArray(rec["genreIds"], `${field}.genreIds`),
		originalKey: expectString(rec["originalKey"], `${field}.originalKey`),
		harmonicContext: expectString(rec["harmonicContext"], `${field}.harmonicContext`),
		practicedKeys: expectStringArray(rec["practicedKeys"], `${field}.practicedKeys`),
		...(notation !== undefined ? { notation } : {}),
		...(sourceReferenceId !== undefined ? { sourceReferenceId } : {}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export const REFERENCE_PURPOSES = ["listening", "mix-reference", "arrangement", "tone", "phrasing"] as const;
export type ReferencePurpose = (typeof REFERENCE_PURPOSES)[number];

export interface Reference {
	readonly id: string;
	readonly title: string;
	readonly artist: string;
	readonly purpose: ReferencePurpose;
	readonly genreIds: readonly string[];
	readonly sourceUrl?: string;
	readonly audioPath?: string;
	readonly analysis?: FormHarmonicAnalysis;
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export function parseReference(value: unknown, field = "reference"): Reference {
	const rec = expectRecord(value, field);
	const sourceUrl = expectOptionalString(rec["sourceUrl"], `${field}.sourceUrl`);
	const audioPath = expectOptionalString(rec["audioPath"], `${field}.audioPath`);

	const analysis =
		rec["analysis"] !== undefined ? parseFormHarmonicAnalysis(rec["analysis"], `${field}.analysis`) : undefined;

	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		title: expectString(rec["title"], `${field}.title`),
		artist: expectString(rec["artist"], `${field}.artist`),
		purpose: expectEnum(rec["purpose"], REFERENCE_PURPOSES, `${field}.purpose`),
		genreIds: expectStringArray(rec["genreIds"], `${field}.genreIds`),
		...(sourceUrl !== undefined ? { sourceUrl } : {}),
		...(audioPath !== undefined ? { audioPath } : {}),
		...(analysis !== undefined ? { analysis } : {}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export const SKILL_DOMAINS = [
	"theory",
	"reading",
	"guitar",
	"piano",
	"vocal",
	"rhythm",
	"ear",
	"improvisation",
	"mixing",
] as const;

export type SkillDomain = (typeof SKILL_DOMAINS)[number];

export const SKILL_STATUSES = ["locked", "ready", "checking", "held"] as const;
export type SkillStatus = (typeof SKILL_STATUSES)[number];

export const SKILL_EVIDENCE_KINDS = ["check", "bpm-milestone", "teacher-verification", "recording"] as const;
export type SkillEvidenceKind = (typeof SKILL_EVIDENCE_KINDS)[number];

export interface SkillEvidence {
	readonly id: string;
	readonly date: string;
	readonly kind: SkillEvidenceKind;
	readonly summary: string;
	readonly verifiedBy?: string;
}

export interface Skill {
	readonly id: string;
	readonly title: string;
	readonly domain: SkillDomain;
	readonly status: SkillStatus;
	readonly prerequisites: readonly string[];
	readonly evidence: readonly SkillEvidence[];
	readonly terms: Readonly<Record<string, string>>;
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export function parseSkill(value: unknown, field = "skill"): Skill {
	const rec = expectRecord(value, field);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		title: expectString(rec["title"], `${field}.title`),
		domain: expectEnum(rec["domain"], SKILL_DOMAINS, `${field}.domain`),
		status: expectEnum(rec["status"], SKILL_STATUSES, `${field}.status`),
		prerequisites: expectStringArray(rec["prerequisites"], `${field}.prerequisites`),
		evidence: expectArray(rec["evidence"], `${field}.evidence`, (item, itemField) => {
			const ev = expectRecord(item, itemField);
			const verifiedBy = expectOptionalString(ev["verifiedBy"], `${itemField}.verifiedBy`);

			return {
				id: expectString(ev["id"], `${itemField}.id`),
				date: expectIsoDateString(ev["date"], `${itemField}.date`),
				kind: expectEnum(ev["kind"], SKILL_EVIDENCE_KINDS, `${itemField}.kind`),
				summary: expectString(ev["summary"], `${itemField}.summary`),
				...(verifiedBy !== undefined ? { verifiedBy } : {}),
			};
		}),
		terms: expectStringRecord(rec["terms"], `${field}.terms`),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export interface HarmonyTemplate {
	readonly id: string;
	readonly name: string;
	readonly romanNumerals: readonly string[];
	readonly notes?: string;
}

export interface Genre {
	readonly id: string;
	readonly name: string;
	readonly rhythmPatternIds: readonly string[];
	readonly harmonyTemplates: readonly HarmonyTemplate[];
	readonly songIds: readonly string[];
	readonly referenceIds: readonly string[];
	readonly interpretationTraits: readonly string[];
	readonly productionTraits: readonly string[];
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export function parseGenre(value: unknown, field = "genre"): Genre {
	const rec = expectRecord(value, field);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		name: expectString(rec["name"], `${field}.name`),
		rhythmPatternIds: expectStringArray(rec["rhythmPatternIds"], `${field}.rhythmPatternIds`),
		harmonyTemplates: expectArray(rec["harmonyTemplates"], `${field}.harmonyTemplates`, (item, itemField) => {
			const tpl = expectRecord(item, itemField);
			const tplNotes = expectOptionalString(tpl["notes"], `${itemField}.notes`);

			return {
				id: expectString(tpl["id"], `${itemField}.id`),
				name: expectString(tpl["name"], `${itemField}.name`),
				romanNumerals: expectStringArray(tpl["romanNumerals"], `${itemField}.romanNumerals`),
				...(tplNotes !== undefined ? { notes: tplNotes } : {}),
			};
		}),
		songIds: expectStringArray(rec["songIds"], `${field}.songIds`),
		referenceIds: expectStringArray(rec["referenceIds"], `${field}.referenceIds`),
		interpretationTraits: expectStringArray(rec["interpretationTraits"], `${field}.interpretationTraits`),
		productionTraits: expectStringArray(rec["productionTraits"], `${field}.productionTraits`),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export const RHYTHM_SUBDIVISIONS = ["eighth", "sixteenth", "triplet"] as const;
export type RhythmSubdivision = (typeof RHYTHM_SUBDIVISIONS)[number];

export type RhythmStep = 0 | 1 | 2;

export interface RhythmLane {
	readonly id: string;
	readonly label: string;
	readonly role: string;
	readonly steps: readonly RhythmStep[];
}

export interface BpmRange {
	readonly min: number;
	readonly max: number;
}

export interface RhythmPattern {
	readonly id: string;
	readonly name: string;
	readonly meter: string;
	readonly subdivision: RhythmSubdivision;
	readonly bars: number;
	readonly bpmRange: BpmRange;
	readonly lanes: readonly RhythmLane[];
	readonly genreIds: readonly string[];
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export function parseRhythmPattern(value: unknown, field = "rhythmPattern"): RhythmPattern {
	const rec = expectRecord(value, field);
	const bpmRec = expectRecord(rec["bpmRange"], `${field}.bpmRange`);
	const minBpm = expectNumber(bpmRec["min"], `${field}.bpmRange.min`, { min: 1, max: 400 });
	const maxBpm = expectNumber(bpmRec["max"], `${field}.bpmRange.max`, { min: minBpm, max: 400 });
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		name: expectString(rec["name"], `${field}.name`),
		meter: expectString(rec["meter"], `${field}.meter`),
		subdivision: expectEnum(rec["subdivision"], RHYTHM_SUBDIVISIONS, `${field}.subdivision`),
		bars: expectNumber(rec["bars"], `${field}.bars`, { integer: true, min: 1 }),
		bpmRange: { min: minBpm, max: maxBpm },
		lanes: expectArray(rec["lanes"], `${field}.lanes`, (item, itemField) => {
			const lane = expectRecord(item, itemField);

			return {
				id: expectString(lane["id"], `${itemField}.id`),
				label: expectString(lane["label"], `${itemField}.label`),
				role: expectString(lane["role"], `${itemField}.role`),
				steps: expectArray(lane["steps"], `${itemField}.steps`, (step, stepField) => {
					const num = expectNumber(step, stepField, { integer: true, min: 0, max: 2 });

					return num as RhythmStep;
				}),
			};
		}),
		genreIds: expectStringArray(rec["genreIds"], `${field}.genreIds`),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

export const PRACTICE_BLOCK_KINDS = [
	"song",
	"drill",
	"ear-drill",
	"rhythm",
	"composition",
	"motif",
	"skill",
	"study",
	"free",
] as const;

export type PracticeBlockKind = (typeof PRACTICE_BLOCK_KINDS)[number];

export interface PracticeLogBlock {
	readonly kind: PracticeBlockKind;
	readonly itemId?: string;
	readonly revisionId?: string;
	readonly label: string;
	readonly durationMin: number;
	readonly bpmAchieved?: number;
	readonly cleanBpms?: readonly number[];
	readonly failedBpms?: readonly number[];
	readonly reps?: number;
	readonly meanOffsetMs?: number;
	readonly checkPassed?: boolean;
	readonly notes?: string;
}

export const PRACTICE_SOURCES = ["measured", "human-reported"] as const;
export type PracticeSource = (typeof PRACTICE_SOURCES)[number];

export interface PracticeLogEntry {
	readonly id: string;
	readonly date: string;
	readonly durationMin: number;
	readonly instrumentId: string;
	readonly weeklyKey?: string;
	readonly blocks: readonly PracticeLogBlock[];
	readonly endedOnEnjoyablePiece: boolean;
	readonly source?: PracticeSource;
	readonly notes?: string;
}

function parseOptionalBpmList(value: unknown, field: string): number[] | undefined {
	return value === undefined
		? undefined
		: expectArray(value, field, (item, itemField) => expectNumber(item, itemField, { min: 1, max: 400 }));
}

export function parsePracticeLogEntry(value: unknown, field = "practiceLogEntry"): PracticeLogEntry {
	const rec = expectRecord(value, field);
	const weeklyKey = expectOptionalString(rec["weeklyKey"], `${field}.weeklyKey`);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	return {
		id: expectString(rec["id"], `${field}.id`),
		date: expectIsoDateString(rec["date"], `${field}.date`),
		durationMin: expectNumber(rec["durationMin"], `${field}.durationMin`, { min: 0.1 }),
		instrumentId: expectString(rec["instrumentId"], `${field}.instrumentId`),
		...(weeklyKey !== undefined ? { weeklyKey } : {}),
		blocks: expectArray(rec["blocks"], `${field}.blocks`, (item, itemField) => {
			const block = expectRecord(item, itemField);
			const itemId = expectOptionalString(block["itemId"], `${itemField}.itemId`);
			const revisionId = expectOptionalString(block["revisionId"], `${itemField}.revisionId`);
			const cleanBpms = parseOptionalBpmList(block["cleanBpms"], `${itemField}.cleanBpms`);
			const failedBpms = parseOptionalBpmList(block["failedBpms"], `${itemField}.failedBpms`);
			const reps = expectOptionalNumber(block["reps"], `${itemField}.reps`, { integer: true, min: 0 });

			const meanOffsetMs = expectOptionalNumber(block["meanOffsetMs"], `${itemField}.meanOffsetMs`, {
				min: -2000,
				max: 2000,
			});

			const bpmAchieved = expectOptionalNumber(block["bpmAchieved"], `${itemField}.bpmAchieved`, {
				min: 1,
				max: 400,
			});

			const checkPassed = expectOptionalBoolean(block["checkPassed"], `${itemField}.checkPassed`);
			const blockNotes = expectOptionalString(block["notes"], `${itemField}.notes`);

			return {
				kind: expectEnum(block["kind"], PRACTICE_BLOCK_KINDS, `${itemField}.kind`),
				...(itemId !== undefined ? { itemId } : {}),
				...(revisionId !== undefined ? { revisionId } : {}),
				label: expectString(block["label"], `${itemField}.label`),
				durationMin: expectNumber(block["durationMin"], `${itemField}.durationMin`, { min: 0 }),
				...(bpmAchieved !== undefined ? { bpmAchieved } : {}),
				...(cleanBpms !== undefined ? { cleanBpms } : {}),
				...(failedBpms !== undefined ? { failedBpms } : {}),
				...(reps !== undefined ? { reps } : {}),
				...(meanOffsetMs !== undefined ? { meanOffsetMs } : {}),
				...(checkPassed !== undefined ? { checkPassed } : {}),
				...(blockNotes !== undefined ? { notes: blockNotes } : {}),
			};
		}),
		endedOnEnjoyablePiece: expectBoolean(rec["endedOnEnjoyablePiece"], `${field}.endedOnEnjoyablePiece`),
		...(rec["source"] !== undefined
			? { source: expectEnum(rec["source"], PRACTICE_SOURCES, `${field}.source`) }
			: {}),
		...(notes !== undefined ? { notes } : {}),
	};
}

export const METRIC_PROVENANCES = ["measured", "estimate", "derived"] as const;
export type MetricProvenance = (typeof METRIC_PROVENANCES)[number];

export const SPECTRUM_BAND_KINDS = ["dip", "resonance", "neutral"] as const;
export type SpectrumBandKind = (typeof SPECTRUM_BAND_KINDS)[number];

export const MIX_CALLOUT_KINDS = ["resonance", "dip", "clipping", "dc-offset", "mono-compatibility"] as const;
export type MixCalloutKind = (typeof MIX_CALLOUT_KINDS)[number];

export const MIX_CALLOUT_SEVERITIES = ["info", "warn", "bad"] as const;
export type MixCalloutSeverity = (typeof MIX_CALLOUT_SEVERITIES)[number];

export interface TaggedMetricValue<T = number> {
	readonly value: T;
	readonly unit?: string;
	readonly provenance: MetricProvenance;
}

export interface SpectrumBandMetric {
	readonly frequencyHz: number;
	readonly levelDb: number;
	readonly referenceLevelDb?: number;
	readonly deltaDb?: number;
	readonly kind: SpectrumBandKind;
	readonly provenance: MetricProvenance;
}

export interface MixReportCallout {
	readonly id: string;
	readonly kind: MixCalloutKind;
	readonly frequencyHz?: number;
	readonly title: string;
	readonly detail: string;
	readonly deltaDb?: number;
	readonly severity: MixCalloutSeverity;
	readonly provenance: MetricProvenance;
}

export interface MixReportMetrics {
	readonly integratedLufs: TaggedMetricValue;
	readonly shortTermMaxLufs?: TaggedMetricValue;
	readonly shortTermMinLufs?: TaggedMetricValue;
	readonly loudnessRangeLu?: TaggedMetricValue;
	readonly referenceIntegratedLufs?: TaggedMetricValue;
	readonly loudnessDeltaDb?: TaggedMetricValue;
	readonly truePeakDbtp: TaggedMetricValue;
	readonly crestFactorDb?: TaggedMetricValue;
	readonly stereoCorrelation?: TaggedMetricValue;
	readonly stereoWidth?: TaggedMetricValue;
	readonly monoCompatibilityWarning?: TaggedMetricValue<boolean>;
	readonly clippingDetected: TaggedMetricValue<boolean>;
	readonly clippingSampleCount?: TaggedMetricValue;
	readonly dcOffsetDetected?: TaggedMetricValue<boolean>;
	readonly dcOffsetDbfs?: TaggedMetricValue;
	readonly spectrumBands: readonly SpectrumBandMetric[];
	readonly callouts?: readonly MixReportCallout[];
}

export interface MixReport {
	readonly id: string;
	readonly bouncePath: string;
	readonly referencePath?: string;
	readonly metrics: MixReportMetrics;
	readonly linkedStudyId?: string;
	readonly notes?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

function parseTaggedNumberMetric(value: unknown, field: string): TaggedMetricValue {
	const rec = expectRecord(value, field);
	const unit = expectOptionalString(rec["unit"], `${field}.unit`);

	return {
		value: expectNumber(rec["value"], `${field}.value`),
		...(unit !== undefined ? { unit } : {}),
		provenance: expectEnum(rec["provenance"], METRIC_PROVENANCES, `${field}.provenance`),
	};
}

function parseTaggedBooleanMetric(value: unknown, field: string): TaggedMetricValue<boolean> {
	const rec = expectRecord(value, field);
	const unit = expectOptionalString(rec["unit"], `${field}.unit`);

	return {
		value: expectBoolean(rec["value"], `${field}.value`),
		...(unit !== undefined ? { unit } : {}),
		provenance: expectEnum(rec["provenance"], METRIC_PROVENANCES, `${field}.provenance`),
	};
}

export function parseMixReport(value: unknown, field = "mixReport"): MixReport {
	const rec = expectRecord(value, field);
	const metricsRec = expectRecord(rec["metrics"], `${field}.metrics`);
	const referencePath = expectOptionalString(rec["referencePath"], `${field}.referencePath`);
	const linkedStudyId = expectOptionalString(rec["linkedStudyId"], `${field}.linkedStudyId`);
	const notes = expectOptionalString(rec["notes"], `${field}.notes`);

	const shortTermMaxLufs =
		metricsRec["shortTermMaxLufs"] !== undefined
			? parseTaggedNumberMetric(metricsRec["shortTermMaxLufs"], `${field}.metrics.shortTermMaxLufs`)
			: undefined;

	const shortTermMinLufs =
		metricsRec["shortTermMinLufs"] !== undefined
			? parseTaggedNumberMetric(metricsRec["shortTermMinLufs"], `${field}.metrics.shortTermMinLufs`)
			: undefined;

	const loudnessRangeLu =
		metricsRec["loudnessRangeLu"] !== undefined
			? parseTaggedNumberMetric(metricsRec["loudnessRangeLu"], `${field}.metrics.loudnessRangeLu`)
			: undefined;

	const referenceIntegratedLufs =
		metricsRec["referenceIntegratedLufs"] !== undefined
			? parseTaggedNumberMetric(metricsRec["referenceIntegratedLufs"], `${field}.metrics.referenceIntegratedLufs`)
			: undefined;

	const loudnessDeltaDb =
		metricsRec["loudnessDeltaDb"] !== undefined
			? parseTaggedNumberMetric(metricsRec["loudnessDeltaDb"], `${field}.metrics.loudnessDeltaDb`)
			: undefined;

	const crestFactorDb =
		metricsRec["crestFactorDb"] !== undefined
			? parseTaggedNumberMetric(metricsRec["crestFactorDb"], `${field}.metrics.crestFactorDb`)
			: undefined;

	const stereoCorrelation =
		metricsRec["stereoCorrelation"] !== undefined
			? parseTaggedNumberMetric(metricsRec["stereoCorrelation"], `${field}.metrics.stereoCorrelation`)
			: undefined;

	const stereoWidth =
		metricsRec["stereoWidth"] !== undefined
			? parseTaggedNumberMetric(metricsRec["stereoWidth"], `${field}.metrics.stereoWidth`)
			: undefined;

	const monoCompatibilityWarning =
		metricsRec["monoCompatibilityWarning"] !== undefined
			? parseTaggedBooleanMetric(metricsRec["monoCompatibilityWarning"], `${field}.metrics.monoCompatibilityWarning`)
			: undefined;

	const clippingSampleCount =
		metricsRec["clippingSampleCount"] !== undefined
			? parseTaggedNumberMetric(metricsRec["clippingSampleCount"], `${field}.metrics.clippingSampleCount`)
			: undefined;

	const dcOffsetDetected =
		metricsRec["dcOffsetDetected"] !== undefined
			? parseTaggedBooleanMetric(metricsRec["dcOffsetDetected"], `${field}.metrics.dcOffsetDetected`)
			: undefined;

	const dcOffsetDbfs =
		metricsRec["dcOffsetDbfs"] !== undefined
			? parseTaggedNumberMetric(metricsRec["dcOffsetDbfs"], `${field}.metrics.dcOffsetDbfs`)
			: undefined;

	const callouts =
		metricsRec["callouts"] !== undefined
			? expectArray(metricsRec["callouts"], `${field}.metrics.callouts`, (item, itemField) => {
					const callout = expectRecord(item, itemField);

					const frequencyHz = expectOptionalNumber(callout["frequencyHz"], `${itemField}.frequencyHz`, {
						min: 1,
						max: 48000,
					});

					const deltaDb = expectOptionalNumber(callout["deltaDb"], `${itemField}.deltaDb`);

					return {
						id: expectString(callout["id"], `${itemField}.id`),
						kind: expectEnum(callout["kind"], MIX_CALLOUT_KINDS, `${itemField}.kind`),
						...(frequencyHz !== undefined ? { frequencyHz } : {}),
						title: expectString(callout["title"], `${itemField}.title`),
						detail: expectString(callout["detail"], `${itemField}.detail`),
						...(deltaDb !== undefined ? { deltaDb } : {}),
						severity: expectEnum(callout["severity"], MIX_CALLOUT_SEVERITIES, `${itemField}.severity`),
						provenance: expectEnum(callout["provenance"], METRIC_PROVENANCES, `${itemField}.provenance`),
					};
				})
			: undefined;

	return {
		id: expectString(rec["id"], `${field}.id`),
		bouncePath: expectString(rec["bouncePath"], `${field}.bouncePath`),
		...(referencePath !== undefined ? { referencePath } : {}),
		metrics: {
			integratedLufs: parseTaggedNumberMetric(metricsRec["integratedLufs"], `${field}.metrics.integratedLufs`),
			...(shortTermMaxLufs !== undefined ? { shortTermMaxLufs } : {}),
			...(shortTermMinLufs !== undefined ? { shortTermMinLufs } : {}),
			...(loudnessRangeLu !== undefined ? { loudnessRangeLu } : {}),
			...(referenceIntegratedLufs !== undefined ? { referenceIntegratedLufs } : {}),
			...(loudnessDeltaDb !== undefined ? { loudnessDeltaDb } : {}),
			truePeakDbtp: parseTaggedNumberMetric(metricsRec["truePeakDbtp"], `${field}.metrics.truePeakDbtp`),
			...(crestFactorDb !== undefined ? { crestFactorDb } : {}),
			...(stereoCorrelation !== undefined ? { stereoCorrelation } : {}),
			...(stereoWidth !== undefined ? { stereoWidth } : {}),
			...(monoCompatibilityWarning !== undefined ? { monoCompatibilityWarning } : {}),
			clippingDetected: parseTaggedBooleanMetric(
				metricsRec["clippingDetected"],
				`${field}.metrics.clippingDetected`,
			),
			...(clippingSampleCount !== undefined ? { clippingSampleCount } : {}),
			...(dcOffsetDetected !== undefined ? { dcOffsetDetected } : {}),
			...(dcOffsetDbfs !== undefined ? { dcOffsetDbfs } : {}),
			spectrumBands: expectArray(
				metricsRec["spectrumBands"],
				`${field}.metrics.spectrumBands`,
				(item, itemField) => {
					const band = expectRecord(item, itemField);
					const referenceLevelDb = expectOptionalNumber(band["referenceLevelDb"], `${itemField}.referenceLevelDb`);
					const deltaDb = expectOptionalNumber(band["deltaDb"], `${itemField}.deltaDb`);

					return {
						frequencyHz: expectNumber(band["frequencyHz"], `${itemField}.frequencyHz`, { min: 1, max: 48000 }),
						levelDb: expectNumber(band["levelDb"], `${itemField}.levelDb`),
						...(referenceLevelDb !== undefined ? { referenceLevelDb } : {}),
						...(deltaDb !== undefined ? { deltaDb } : {}),
						kind: expectEnum(band["kind"], SPECTRUM_BAND_KINDS, `${itemField}.kind`),
						provenance: expectEnum(band["provenance"], METRIC_PROVENANCES, `${itemField}.provenance`),
					};
				},
			),
			...(callouts !== undefined ? { callouts } : {}),
		},
		...(linkedStudyId !== undefined ? { linkedStudyId } : {}),
		...(notes !== undefined ? { notes } : {}),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
	};
}

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	lit,
	map,
	method,
	nul,
	nullable,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	Server,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { tomPlugin } from "./plugin.ts";
import {
	AgentContextInputSchema,
	AgentContextResultSchema,
	AgentCreateTopicInputSchema,
	AgentLearnerUpdateInputSchema,
	AgentLearnerUpdateResultSchema,
	AgentOpenPracticeInputSchema,
	AgentOpenPracticeResultSchema,
	AgentProposeStudyInputSchema,
	AgentProposeStudyResultSchema,
	AgentRecordPracticeInputSchema,
	AgentRecordPracticeResultSchema,
	AgentUpdateStudyInputSchema,
	AgentUpdateStudyResultSchema,
	EditStudyInputSchema,
	LearnerUpdateDecisionInputSchema,
	LearnerUpdateSchema,
	ReadStudyRevisionInputSchema,
	StudyBatchDecisionInputSchema,
	StudyBatchDecisionResultSchema,
	StudyDecisionInputSchema,
	StudyItemSchema,
	StudyRevisionContentSchema,
	TopicSchema,
} from "./src/agent/schemas.ts";
import {
	BLOCK_TYPES,
	INSTRUMENT_VIEWS,
	LINKABLE_COLLECTIONS,
	PRACTICE_CONTROLS,
	STUDY_KINDS,
	STUDY_STATUSES,
} from "./src/library/types.ts";

export const TomApp = tomPlugin.app("app");

export const TomPlace = tomPlugin.workspace("place", {
	leaf: false,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
});

export const TopicIdSchema = str({ min: 1, max: 120 });

export const TomChat = tomPlugin.remote("chat", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		open: method(obj({ topic: opt(TopicIdSchema), song: opt(TopicIdSchema) }), WorkspaceId),
		reset: method(obj({ topic: opt(TopicIdSchema), song: opt(TopicIdSchema) }), WorkspaceId),
	},
});

const StageStemIdSchema = oneOf("vocals", "drums", "bass", "guitar", "piano", "other");

export const StageLayersSchema = obj({
	standardStaff: opt(bool()),
	tab: opt(bool()),
	chordSymbols: opt(bool()),
	romanNumerals: opt(bool()),
	fingerings: opt(bool()),
	lyrics: opt(bool()),
});

export const StageLiveSchema = obj({
	stage: oneOf("guitar", "piano", "vocal"),
	media: oneOf("video", "audio", "synth", "none"),
	loaded: bool(),
	playing: bool(),
	timeSec: num({ min: 0 }),
	durationSec: num({ min: 0 }),
	bar: opt(int({ min: 1 })),
	sectionId: opt(str({ max: 120 })),
	loop: nullable(
		obj({
			label: str({ max: 120 }),
			startSec: num({ min: 0 }),
			endSec: num({ min: 0 }),
			startBar: opt(int({ min: 1 })),
			endBar: opt(int({ min: 1 })),
			sectionId: opt(str({ max: 120 })),
		}),
	),
	speedPercent: int({ min: 1, max: 400 }),
	transpose: int({ min: -48, max: 48 }),
	stems: arr(obj({ id: StageStemIdSchema, gain: num({ min: 0, max: 100 }), muted: bool(), solo: bool() }), {
		max: 6,
	}),
	layers: opt(StageLayersSchema),
});

export const StageCommandSchema = obj({
	op: oneOf("read", "seek", "play", "pause", "loop", "clear-loop", "speed", "stem", "layers"),
	timeSec: opt(num({ min: 0, max: 86_400 })),
	bar: opt(int({ min: 1, max: 10_000 })),
	section: opt(str({ min: 1, max: 120 })),
	startBar: opt(int({ min: 1, max: 10_000 })),
	endBar: opt(int({ min: 1, max: 10_000 })),
	percent: opt(int({ min: 50, max: 150 })),
	stem: opt(StageStemIdSchema),
	gain: opt(int({ min: 0, max: 100 })),
	muted: opt(bool()),
	solo: opt(bool()),
	layers: opt(StageLayersSchema),
});

const StagePageIdSchema = str({ min: 1, max: 80 });

export const TomStage = tomPlugin.remote("stage", {
	version: 1,
	params: { session: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		commands: whileFollowed(arr(obj({ id: str(), page: str(), command: StageCommandSchema }), { max: 50 })),
	},
	methods: {
		report: method(obj({ page: StagePageIdSchema, activeAt: num({ min: 0 }), state: StageLiveSchema }), nul()),
		ack: method(
			obj({
				page: StagePageIdSchema,
				command: str({ min: 1, max: 80 }),
				error: opt(str({ max: 500 })),
				state: opt(StageLiveSchema),
			}),
			nul(),
		),
		leave: method(obj({ page: StagePageIdSchema }), nul()),
	},
});

export const StageAgentResultSchema = obj({ done: bool(), message: str({ max: 16_000 }) });

export const ReadScoreInputSchema = obj({ fromBar: opt(int({ min: 1 })), toBar: opt(int({ min: 1 })) });

export const FrameCropSchema = obj({
	x: num({ min: 0, max: 1 }),
	y: num({ min: 0, max: 1 }),
	w: num({ min: 0.05, max: 1 }),
	h: num({ min: 0.05, max: 1 }),
});

export const VideoFramesInputSchema = obj({
	times: arr(num({ min: 0 }), { min: 1, max: 6 }),
	crop: opt(FrameCropSchema),
	width: opt(int({ min: 160, max: 1280 })),
});

export const VideoFramesResultSchema = obj({
	message: str({ max: 2000 }),
	frames: arr(obj({ timeSec: num({ min: 0 }), data: str({ max: 3_000_000 }), mimeType: lit("image/jpeg") }), {
		max: 6,
	}),
});

export const ScoreFixEditsSchema = arr(obj({ old: str({ min: 1, max: 4000 }), new: str({ max: 4000 }) }), {
	min: 1,
	max: 40,
});

export const ScoreFixSchema = obj({
	id: str({ max: 80 }),
	songId: TopicIdSchema,
	title: str({ max: 200 }),
	note: str({ max: 1000 }),
	status: oneOf("pending", "accepted", "dropped", "stale"),
	proposedAt: str({ max: 64 }),
	decidedAt: opt(str({ max: 64 })),
	lines: arr(obj({ op: oneOf("add", "remove"), text: str({ max: 4000 }) }), { max: 400 }),
	tuning: opt(obj({ from: str({ max: 80 }), to: str({ min: 1, max: 80 }) })),
	replacement: opt(
		obj({
			bars: int({ min: 0 }),
			chords: arr(str({ max: 40 }), { max: 24 }),
			medianMs: num({ min: 0 }),
			within50: num({ min: 0, max: 1 }),
		}),
	),
});

export const TabProposalInputSchema = obj({
	note: str({ min: 1, max: 1000 }),
	format: oneOf("alphatex", "musicxml", "guitarpro"),
	content: str({ min: 1, max: 4_000_000 }),
	track: opt(int({ min: 0, max: 64 })),
});

export const ScoreFixInputSchema = obj({
	note: str({ min: 1, max: 1000 }),
	edits: opt(ScoreFixEditsSchema),
	tuning: opt(str({ min: 1, max: 80 })),
});

export const TAKE_AUDIO_MAX_CHARS = 12_000_000;

export const TomTakes = tomPlugin.remote("takes", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		stage: method(
			obj({ audio: str({ min: 1, max: TAKE_AUDIO_MAX_CHARS }), mimeType: str({ min: 1, max: 100 }) }),
			obj({ audio: str() }),
		),
		keep: method(
			obj({
				audio: str({ min: 1, max: 80 }),
				take: str({ min: 1, max: 80 }),
				conversation: str({ max: 20 }),
				recordedAt: str({ min: 1, max: 40 }),
				durationSec: num({ min: 0, max: 86_400 }),
			}),
			nullable(obj({ path: str(), mimeType: str(), bytes: int({ min: 0 }) })),
		),
	},
});

export const LEARN_CHUNK_MAX_CHARS = 8_000_000;

export const LearnStageIdSchema = oneOf("download", "import", "stems", "beats", "structure", "transcription");

export const LearnStageSchema = obj({
	stage: LearnStageIdSchema,
	status: oneOf("pending", "running", "done", "cached", "failed", "unavailable", "cancelled"),
	message: opt(str({ max: 4000 })),
	tool: opt(str({ max: 40 })),
	installHint: opt(str({ max: 1000 })),
	startedAt: opt(str({ max: 40 })),
	endedAt: opt(str({ max: 40 })),
});

export const LearnRunSchema = obj({
	id: str({ min: 1, max: 80 }),
	person: PersonId,
	source: obj({ kind: oneOf("url", "file", "song"), label: str({ min: 1, max: 4000 }) }),
	status: oneOf("running", "done", "failed", "cancelled"),
	stages: arr(LearnStageSchema, { max: 8 }),
	startedAt: str({ max: 40 }),
	endedAt: opt(str({ max: 40 })),
	songId: opt(str({ max: 120 })),
	songTitle: opt(str({ max: 200 })),
});

export type LearnRun = Static<typeof LearnRunSchema>;

/**
 * Learn from a recording: a person pastes a link or drops a file and Tom's server runs Tom Audio's cover pipeline on it
 * (download, stems, beats, sections, transcription), then adds a song to the library. Given a learned song without a
 * score, it runs only the transcription and writes the song's draft score. People only: an agent has no way to start a
 * download.
 */
export const TomLearn = tomPlugin.remote("learn", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		runs: whileFollowed(arr(LearnRunSchema, { max: 100 })),
	},
	methods: {
		upload: method(
			obj({
				upload: opt(str({ min: 1, max: 80 })),
				chunk: str({ max: LEARN_CHUNK_MAX_CHARS }),
				fileName: str({ min: 1, max: 300 }),
			}),
			obj({ upload: str(), bytes: int({ min: 0 }) }),
		),
		start: method(
			obj({
				url: opt(str({ min: 1, max: 4000 })),
				upload: opt(str({ min: 1, max: 80 })),
				songId: opt(str({ min: 1, max: 120 })),
				title: opt(str({ max: 200 })),
			}),
			obj({ run: str() }),
		),
		cancel: method(obj({ run: str({ min: 1, max: 80 }) }), nul()),
		dismiss: method(obj({ run: str({ min: 1, max: 80 }) }), nul()),
	},
});

export const StageTargetSchema = oneOf("guitar", "piano", "vocal");

export const MusicSessionContextSchema = obj({
	songId: opt(str({ max: 120 })),
	songTitle: opt(str({ max: 200 })),
	songKey: opt(str({ max: 32 })),
	bpm: opt(num({ min: 20, max: 320 })),
	stageTarget: opt(StageTargetSchema),
});

export type MusicSessionContext = Static<typeof MusicSessionContextSchema>;

export const MusicSessionKind = tomPlugin.thing("music-session", {
	version: 1,
	make: { atLeast: editor },
	state: {
		context: MusicSessionContextSchema,
	},
	methods: {
		update: method(MusicSessionContextSchema, nul()),
	},
	ticks: {
		read: {
			label: messages.message("musicSessionTickRead"),
			gives: ["context"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("musicSessionTickEdit"),
			gives: ["read", "update"],
			atLeast: participant,
		},
	},
	input: MusicSessionContextSchema,
});

export type MusicSessionThing = IdOf<typeof MusicSessionKind>;

export const NoteConventionSchema = oneOf("letter", "solfege", "german");
export const ChordConventionSchema = oneOf("international", "brazilian");
export const ThemePreferenceSchema = oneOf("light", "dark", "system");

export const TomStorageConfigSchema = obj({
	libraryDir: str({ min: 1, max: 1000 }),
	recordingsDir: str({ min: 1, max: 1000 }),
	cacheDir: str({ min: 1, max: 1000 }),
});

export const TomDomainModulesConfigSchema = obj({
	instruments: bool(),
	repertoire: bool(),
	compositions: bool(),
	drills: bool(),
	earTraining: bool(),
	motifs: bool(),
	references: bool(),
	skills: bool(),
	genres: bool(),
	rhythm: bool(),
	practiceLogs: bool(),
	mixReports: bool(),
	harmonicAnalysis: bool(),
});

export const TomBilingualModeConfigSchema = obj({
	enabled: bool(),
	secondaryLocale: opt(str({ min: 1, max: 32 })),
});

export const TomMusicI18nConfigSchema = obj({
	locale: str({ min: 1, max: 32 }),
	noteConvention: NoteConventionSchema,
	chordConvention: ChordConventionSchema,
	bilingualMode: TomBilingualModeConfigSchema,
});

export const TomConfigSchema = obj({
	schemaVersion: lit(1),
	storage: TomStorageConfigSchema,
	modules: TomDomainModulesConfigSchema,
	i18n: TomMusicI18nConfigSchema,
	theme: ThemePreferenceSchema,
});

export const InstrumentFamilySchema = oneOf(
	"guitar",
	"piano",
	"vocal",
	"bass",
	"percussion",
	"strings",
	"winds",
	"other",
);

export const StageNotationLayerSchema = oneOf("standard", "tab", "chords", "roman-numerals", "fingerings", "lyrics");

export const PitchRangeSchema = obj({
	low: str({ min: 1, max: 16 }),
	high: str({ min: 1, max: 16 }),
});

export const InstrumentSchema = obj({
	id: str({ min: 1, max: 120 }),
	name: str({ min: 1, max: 160 }),
	family: InstrumentFamilySchema,
	tuning: opt(str({ max: 120 })),
	strings: opt(arr(str({ max: 16 }), { max: 16 })),
	range: opt(PitchRangeSchema),
	comfortRange: opt(PitchRangeSchema),
	bindings: obj({
		midiInputName: opt(str({ max: 200 })),
		midiChannel: opt(int({ min: 1, max: 16 })),
		micInputName: opt(str({ max: 200 })),
	}),
	defaultStageLayers: arr(StageNotationLayerSchema, { max: 10 }),
	notes: opt(str({ max: 2000 })),
	createdAt: str({ min: 1, max: 64 }),
	updatedAt: str({ min: 1, max: 64 }),
});

export const SongStateSchema = oneOf("want-to-learn", "practicing", "playable", "rusty");

export const FormAnalysisSectionSchema = obj({
	label: str({ min: 1, max: 80 }),
	startBar: int({ min: 1 }),
	endBar: int({ min: 1 }),
	romanNumerals: arr(str({ max: 64 }), { max: 200 }),
	notes: opt(str({ max: 1000 })),
});

export const FormHarmonicAnalysisSchema = obj({
	form: str({ min: 1, max: 120 }),
	keyCenter: str({ min: 1, max: 32 }),
	sections: arr(FormAnalysisSectionSchema, { max: 64 }),
	modulations: arr(
		obj({
			bar: int({ min: 1 }),
			fromKey: str({ min: 1, max: 32 }),
			toKey: str({ min: 1, max: 32 }),
			pivot: opt(str({ max: 64 })),
			notes: opt(str({ max: 500 })),
		}),
		{ max: 64 },
	),
	voiceLeading: arr(
		obj({
			startBar: int({ min: 1 }),
			endBar: opt(int({ min: 1 })),
			description: str({ min: 1, max: 500 }),
			voices: opt(arr(str({ max: 64 }), { max: 16 })),
		}),
		{ max: 64 },
	),
});

export const SongSchema = obj({
	id: str({ min: 1, max: 120 }),
	title: str({ min: 1, max: 200 }),
	artist: str({ min: 1, max: 200 }),
	instrumentIds: arr(str({ min: 1, max: 120 }), { max: 20 }),
	genreIds: arr(str({ min: 1, max: 120 }), { max: 20 }),
	state: SongStateSchema,
	key: str({ min: 1, max: 32 }),
	tuning: opt(str({ max: 120 })),
	capo: opt(int({ min: 0, max: 24 })),
	bpmTarget: opt(num({ min: 1, max: 400 })),
	bpmCurrent: opt(num({ min: 1, max: 400 })),
	bpmHistory: arr(
		obj({
			date: str({ min: 1, max: 64 }),
			bpm: num({ min: 1, max: 400 }),
			notes: opt(str({ max: 500 })),
		}),
		{ max: 200 },
	),
	sourceUrl: opt(str({ max: 1000 })),
	sections: arr(
		obj({
			id: str({ min: 1, max: 120 }),
			label: str({ min: 1, max: 120 }),
			startSec: num({ min: 0 }),
			endSec: num({ min: 0 }),
			startBar: opt(int({ min: 1 })),
			endBar: opt(int({ min: 1 })),
		}),
		{ max: 100 },
	),
	focusClips: arr(
		obj({
			id: str({ min: 1, max: 120 }),
			label: str({ min: 1, max: 120 }),
			startBar: int({ min: 1 }),
			endBar: int({ min: 1 }),
			targetBpm: opt(num({ min: 1, max: 400 })),
			notes: opt(str({ max: 500 })),
		}),
		{ max: 100 },
	),
	media: opt(
		obj({
			sourceKey: str({ min: 1, max: 120 }),
			audioPath: str({ min: 1, max: 4000 }),
			videoPath: opt(str({ max: 4000 })),
			stems: opt(map(str({ max: 4000 }))),
			stemBackend: opt(str({ max: 80 })),
			beatsPath: opt(str({ max: 4000 })),
			tuningUncertain: opt(bool()),
			transcriptionUnavailable: opt(str({ max: 1000 })),
			learnedAt: str({ min: 1, max: 64 }),
		}),
	),
	verifiedBars: arr(int({ min: 1 }), { max: 500 }),
	analysis: opt(FormHarmonicAnalysisSchema),
	lastPracticedAt: opt(str({ max: 64 })),
	notes: opt(str({ max: 4000 })),
	createdAt: str({ min: 1, max: 64 }),
	updatedAt: str({ min: 1, max: 64 }),
});

export const CompositionAuthorshipSchema = union([
	obj({
		author: lit("human"),
		source: lit("human-written"),
	}),
	obj({
		author: lit("human"),
		source: lit("human-take-transcription"),
		takeId: str({ min: 1, max: 120 }),
	}),
]);

export const CompositionVersionSchema = obj({
	version: int({ min: 1 }),
	createdAt: str({ min: 1, max: 64 }),
	authorship: CompositionAuthorshipSchema,
	lyrics: str({ max: 40000 }),
	lyricsFile: str({ min: 1, max: 120 }),
	chordNotes: opt(str({ max: 8000 })),
	melodyNotes: opt(str({ max: 8000 })),
	notes: opt(str({ max: 2000 })),
});

export const CompositionTakeSchema = obj({
	id: str({ min: 1, max: 120 }),
	recordedAt: str({ min: 1, max: 64 }),
	recordingPath: str({ min: 1, max: 1000 }),
	durationSec: opt(num({ min: 0 })),
	notes: opt(str({ max: 1000 })),
});

export const CompositionStudyQuestionSchema = obj({
	id: str({ min: 1, max: 120 }),
	question: str({ min: 1, max: 1000 }),
	skillId: opt(str({ max: 120 })),
	sessionId: opt(str({ max: 120 })),
	resolved: bool(),
	createdAt: str({ min: 1, max: 64 }),
});

export const CompositionSchema = obj({
	id: str({ min: 1, max: 120 }),
	title: str({ min: 1, max: 200 }),
	intention: str({ max: 1000 }),
	instrumentIds: arr(str({ min: 1, max: 120 }), { max: 20 }),
	key: str({ min: 1, max: 32 }),
	meter: str({ min: 1, max: 16 }),
	bpm: num({ min: 1, max: 400 }),
	originalVersion: CompositionVersionSchema,
	versions: arr(CompositionVersionSchema, { max: 100 }),
	takes: arr(CompositionTakeSchema, { max: 200 }),
	mixBounces: arr(
		obj({
			id: str({ min: 1, max: 120 }),
			createdAt: str({ min: 1, max: 64 }),
			bouncePath: str({ min: 1, max: 1000 }),
			mixReportId: opt(str({ max: 120 })),
			notes: opt(str({ max: 1000 })),
		}),
		{ max: 100 },
	),
	analysis: opt(FormHarmonicAnalysisSchema),
	studyQuestions: arr(CompositionStudyQuestionSchema, { max: 200 }),
	createdAt: str({ min: 1, max: 64 }),
	updatedAt: str({ min: 1, max: 64 }),
});

export const ReferencePurposeSchema = oneOf("listening", "mix-reference", "arrangement", "tone", "phrasing");

export const ReferenceSchema = obj({
	id: str({ min: 1, max: 120 }),
	title: str({ min: 1, max: 200 }),
	artist: str({ min: 1, max: 200 }),
	purpose: ReferencePurposeSchema,
	genreIds: arr(str({ min: 1, max: 120 }), { max: 20 }),
	sourceUrl: opt(str({ max: 1000 })),
	audioPath: opt(str({ max: 1000 })),
	analysis: opt(FormHarmonicAnalysisSchema),
	notes: opt(str({ max: 4000 })),
	createdAt: str({ min: 1, max: 64 }),
	updatedAt: str({ min: 1, max: 64 }),
});

export const PracticeLogEntrySchema = obj({
	id: str({ min: 1, max: 120 }),
	date: str({ min: 1, max: 64 }),
	durationMin: num({ min: 0.1 }),
	instrumentId: str({ min: 1, max: 120 }),
	weeklyKey: opt(str({ max: 32 })),
	blocks: arr(
		obj({
			kind: oneOf("song", "drill", "ear-drill", "rhythm", "composition", "motif", "skill", "study", "free"),
			itemId: opt(str({ max: 120 })),
			revisionId: opt(str({ max: 32 })),
			label: str({ min: 1, max: 200 }),
			durationMin: num({ min: 0 }),
			bpmAchieved: opt(num({ min: 1, max: 400 })),
			cleanBpms: opt(arr(num({ min: 1, max: 400 }), { max: 50 })),
			failedBpms: opt(arr(num({ min: 1, max: 400 }), { max: 50 })),
			reps: opt(int({ min: 0 })),
			meanOffsetMs: opt(num({ min: -2000, max: 2000 })),
			checkPassed: opt(bool()),
			notes: opt(str({ max: 500 })),
		}),
		{ max: 50 },
	),
	endedOnEnjoyablePiece: bool(),
	source: opt(oneOf("measured", "human-reported")),
	notes: opt(str({ max: 1000 })),
});

export const MetricProvenanceSchema = oneOf("measured", "estimate", "derived");
export const SpectrumBandKindSchema = oneOf("dip", "resonance", "neutral");
export const MixCalloutKindSchema = oneOf("resonance", "dip", "clipping", "dc-offset", "mono-compatibility");
export const MixCalloutSeveritySchema = oneOf("info", "warn", "bad");

export const TaggedNumberMetricSchema = obj({
	value: num(),
	unit: opt(str({ max: 32 })),
	provenance: MetricProvenanceSchema,
});

export const TaggedBooleanMetricSchema = obj({
	value: bool(),
	unit: opt(str({ max: 32 })),
	provenance: MetricProvenanceSchema,
});

export const SpectrumBandMetricSchema = obj({
	frequencyHz: num({ min: 1, max: 48000 }),
	levelDb: num(),
	referenceLevelDb: opt(num()),
	deltaDb: opt(num()),
	kind: SpectrumBandKindSchema,
	provenance: MetricProvenanceSchema,
});

export const MixReportCalloutSchema = obj({
	id: str({ min: 1, max: 120 }),
	kind: MixCalloutKindSchema,
	frequencyHz: opt(num({ min: 1, max: 48000 })),
	title: str({ min: 1, max: 200 }),
	detail: str({ min: 1, max: 500 }),
	deltaDb: opt(num()),
	severity: MixCalloutSeveritySchema,
	provenance: MetricProvenanceSchema,
});

export const MixReportMetricsSchema = obj({
	integratedLufs: TaggedNumberMetricSchema,
	shortTermMaxLufs: opt(TaggedNumberMetricSchema),
	shortTermMinLufs: opt(TaggedNumberMetricSchema),
	loudnessRangeLu: opt(TaggedNumberMetricSchema),
	referenceIntegratedLufs: opt(TaggedNumberMetricSchema),
	loudnessDeltaDb: opt(TaggedNumberMetricSchema),
	truePeakDbtp: TaggedNumberMetricSchema,
	crestFactorDb: opt(TaggedNumberMetricSchema),
	stereoCorrelation: opt(TaggedNumberMetricSchema),
	stereoWidth: opt(TaggedNumberMetricSchema),
	monoCompatibilityWarning: opt(TaggedBooleanMetricSchema),
	clippingDetected: TaggedBooleanMetricSchema,
	clippingSampleCount: opt(TaggedNumberMetricSchema),
	dcOffsetDetected: opt(TaggedBooleanMetricSchema),
	dcOffsetDbfs: opt(TaggedNumberMetricSchema),
	spectrumBands: arr(SpectrumBandMetricSchema, { max: 64 }),
	callouts: opt(arr(MixReportCalloutSchema, { max: 32 })),
});

export const MixReportSchema = obj({
	id: str({ min: 1, max: 120 }),
	bouncePath: str({ min: 1, max: 1000 }),
	referencePath: opt(str({ max: 1000 })),
	metrics: MixReportMetricsSchema,
	linkedStudyId: opt(str({ max: 120 })),
	notes: opt(str({ max: 2000 })),
	createdAt: str({ min: 1, max: 64 }),
	updatedAt: str({ min: 1, max: 64 }),
});

export const AnalyzeMixBounceInputSchema = obj({
	bouncePath: str({ min: 1, max: 1000 }),
	referencePath: opt(str({ max: 1000 })),
	notes: opt(str({ max: 2000 })),
});

export const LinkMixStudyInputSchema = obj({
	reportId: str({ min: 1, max: 120 }),
	studyId: str({ min: 1, max: 120 }),
});

export const ToolHealthStatusSchema = oneOf("ready", "missing", "optional");

export const ToolHealthItemSchema = obj({
	id: str({ min: 1, max: 64 }),
	name: str({ min: 1, max: 120 }),
	detail: str({ max: 200 }),
	status: ToolHealthStatusSchema,
	version: opt(str({ max: 64 })),
	installCommand: opt(str({ max: 300 })),
});

export const ToolHealthReportSchema = obj({
	checkedAt: str({ min: 1, max: 64 }),
	readyCount: int({ min: 0 }),
	totalCount: int({ min: 0 }),
	recommendedCommand: str({ max: 400 }),
	items: arr(ToolHealthItemSchema, { max: 20 }),
});

export const SkillDomainSchema = oneOf(
	"theory",
	"reading",
	"guitar",
	"piano",
	"vocal",
	"rhythm",
	"ear",
	"improvisation",
	"mixing",
);

export const SkillStatusSchema = oneOf("locked", "ready", "checking", "held");

export const SkillEvidenceKindSchema = oneOf("check", "bpm-milestone", "teacher-verification", "recording");

export const SkillEvidenceSchema = obj({
	id: str({ min: 1, max: 120 }),
	date: str({ min: 1, max: 64 }),
	kind: SkillEvidenceKindSchema,
	summary: str({ min: 1, max: 500 }),
	verifiedBy: opt(str({ max: 160 })),
});

export const SkillSchema = obj({
	id: str({ min: 1, max: 120 }),
	title: str({ min: 1, max: 200 }),
	domain: SkillDomainSchema,
	status: SkillStatusSchema,
	prerequisites: arr(str({ min: 1, max: 120 }), { max: 50 }),
	evidence: arr(SkillEvidenceSchema, { max: 100 }),
	terms: map(str({ max: 240 })),
	notes: opt(str({ max: 2000 })),
	createdAt: str({ min: 1, max: 64 }),
	updatedAt: str({ min: 1, max: 64 }),
});

export const WeeklyKeyInfoSchema = obj({
	index: int({ min: 0, max: 11 }),
	majorRoot: str({ min: 1, max: 16 }),
	relativeMinor: str({ min: 1, max: 16 }),
	key: str({ min: 1, max: 32 }),
	isoWeek: str({ min: 1, max: 16 }),
	isoYear: int({ min: 1970, max: 9999 }),
	weekNumber: int({ min: 1, max: 53 }),
});

export const RustySongCandidateSchema = obj({
	songId: str({ min: 1, max: 120 }),
	title: str({ min: 1, max: 200 }),
	artist: str({ min: 1, max: 200 }),
	state: SongStateSchema,
	daysSincePracticed: int({ min: 0 }),
	lastPracticedAt: opt(str({ max: 64 })),
});

export const DailyPracticePlanBlockSchema = obj({
	id: str({ min: 1, max: 120 }),
	category: oneOf("technique", "theory", "ear-rhythm", "repertoire"),
	kind: oneOf("song", "drill", "ear-drill", "rhythm", "composition", "motif", "skill", "free"),
	itemId: opt(str({ max: 120 })),
	label: str({ min: 1, max: 200 }),
	durationMin: num({ min: 0 }),
	notes: str({ max: 600 }),
	isEnjoyableClosing: bool(),
});

export const DailyPracticePlanSchema = obj({
	mode: oneOf("full", "short"),
	totalMinutes: num({ min: 1 }),
	weeklyKey: WeeklyKeyInfoSchema,
	rustySongs: arr(RustySongCandidateSchema, { max: 100 }),
	blocks: arr(DailyPracticePlanBlockSchema, { max: 20 }),
	endsOnEnjoyablePiece: bool(),
});

export const WeeklyRoutineSummarySchema = obj({
	weeklyKey: WeeklyKeyInfoSchema,
	rustyThresholdDays: int({ min: 1, max: 365 }),
	rustySongs: arr(RustySongCandidateSchema, { max: 100 }),
	fullPlan: DailyPracticePlanSchema,
	shortPlan: DailyPracticePlanSchema,
});

export const RecordPracticeLogInputSchema = obj({
	date: opt(str({ max: 64 })),
	instrumentId: str({ min: 1, max: 120 }),
	durationMin: opt(num({ min: 0.1 })),
	weeklyKey: opt(str({ max: 32 })),
	blocks: arr(
		obj({
			kind: oneOf("song", "drill", "ear-drill", "rhythm", "composition", "motif", "skill", "study", "free"),
			itemId: opt(str({ max: 120 })),
			label: str({ min: 1, max: 200 }),
			durationMin: num({ min: 0 }),
			bpmAchieved: opt(num({ min: 1, max: 400 })),
			checkPassed: opt(bool()),
			notes: opt(str({ max: 500 })),
		}),
		{ max: 50 },
	),
	endedOnEnjoyablePiece: opt(bool()),
	notes: opt(str({ max: 1000 })),
});

export const UpdateSkillStatusInputSchema = obj({
	skillId: str({ min: 1, max: 120 }),
	targetStatus: SkillStatusSchema,
	evidence: opt(
		obj({
			kind: SkillEvidenceKindSchema,
			summary: str({ min: 1, max: 500 }),
			verifiedBy: opt(str({ max: 160 })),
			date: opt(str({ max: 64 })),
		}),
	),
});

export const CollabRoleSchema = oneOf("owner", "editor", "teacher", "bandmate", "viewer");
export const CollabItemKindSchema = oneOf("song", "composition");
export const TabEditStatusSchema = oneOf("pending", "accepted", "kept-mine");
export const AssignedPracticeKindSchema = oneOf("focus-clip", "drill");
export const AssignedPracticeStatusSchema = oneOf("assigned", "added-to-plan", "completed");
export const SharedBundleKindSchema = oneOf("transposed-chart", "mix-report");

export const CollabMemberSchema = obj({
	id: str({ min: 1, max: 120 }),
	name: str({ min: 1, max: 160 }),
	role: CollabRoleSchema,
	instrumentLabel: opt(str({ max: 160 })),
});

export const PinnedCommentReplySchema = obj({
	id: str({ min: 1, max: 120 }),
	authorName: str({ min: 1, max: 160 }),
	authorRole: CollabRoleSchema,
	text: str({ min: 1, max: 2000 }),
	createdAt: str({ min: 1, max: 64 }),
	authorship: opt(CompositionAuthorshipSchema),
});

export const PinnedCommentSchema = obj({
	id: str({ min: 1, max: 120 }),
	itemId: str({ min: 1, max: 120 }),
	itemKind: CollabItemKindSchema,
	takeId: opt(str({ max: 120 })),
	barNumber: opt(int({ min: 1, max: 2000 })),
	timestampSec: opt(num({ min: 0, max: 86400 })),
	authorName: str({ min: 1, max: 160 }),
	authorRole: CollabRoleSchema,
	text: str({ min: 1, max: 2000 }),
	replies: arr(PinnedCommentReplySchema, { max: 100 }),
	resolved: bool(),
	createdAt: str({ min: 1, max: 64 }),
	authorship: opt(CompositionAuthorshipSchema),
});

export const TabEditProposalSchema = obj({
	id: str({ min: 1, max: 120 }),
	itemId: str({ min: 1, max: 120 }),
	itemKind: CollabItemKindSchema,
	barNumber: int({ min: 1, max: 2000 }),
	chordLabel: opt(str({ max: 120 })),
	originalAlphaTex: str({ max: 4000 }),
	proposedAlphaTex: str({ min: 1, max: 4000 }),
	note: str({ max: 1000 }),
	proposedBy: str({ min: 1, max: 160 }),
	proposedByRole: CollabRoleSchema,
	status: TabEditStatusSchema,
	resolvedBy: opt(str({ max: 160 })),
	resolvedAt: opt(str({ max: 64 })),
	createdAt: str({ min: 1, max: 64 }),
	authorship: opt(CompositionAuthorshipSchema),
});

export const AssignedPracticeItemSchema = obj({
	id: str({ min: 1, max: 120 }),
	itemId: str({ min: 1, max: 120 }),
	kind: AssignedPracticeKindSchema,
	title: str({ min: 1, max: 200 }),
	detail: str({ max: 600 }),
	startBar: opt(int({ min: 1, max: 2000 })),
	endBar: opt(int({ min: 1, max: 2000 })),
	targetBpm: opt(num({ min: 1, max: 400 })),
	assignedBy: str({ min: 1, max: 160 }),
	assignedByRole: CollabRoleSchema,
	status: AssignedPracticeStatusSchema,
	createdAt: str({ min: 1, max: 64 }),
});

export const TeacherSkillVerificationSchema = obj({
	id: str({ min: 1, max: 120 }),
	skillId: str({ min: 1, max: 120 }),
	skillTitle: str({ min: 1, max: 200 }),
	domain: SkillDomainSchema,
	verifiedBy: str({ min: 1, max: 160 }),
	verifiedByRole: lit("teacher"),
	summary: str({ min: 1, max: 500 }),
	takeId: opt(str({ max: 120 })),
	barRangeLabel: opt(str({ max: 120 })),
	verifiedAt: str({ min: 1, max: 64 }),
});

export const SharedBandBundleSchema = obj({
	id: str({ min: 1, max: 120 }),
	itemId: str({ min: 1, max: 120 }),
	kind: SharedBundleKindSchema,
	title: str({ min: 1, max: 200 }),
	targetKey: opt(str({ max: 32 })),
	bpm: opt(num({ min: 1, max: 400 })),
	stemsSummary: opt(str({ max: 500 })),
	mixReportId: opt(str({ max: 120 })),
	notes: opt(str({ max: 1000 })),
	sharedBy: str({ min: 1, max: 160 }),
	sharedByRole: CollabRoleSchema,
	createdAt: str({ min: 1, max: 64 }),
});

export const CollabThreadSchema = obj({
	mode: lit("async"),
	itemId: str({ min: 1, max: 120 }),
	itemKind: CollabItemKindSchema,
	itemTitle: str({ min: 1, max: 200 }),
	takeLabel: opt(str({ max: 200 })),
	durationSec: opt(num({ min: 0, max: 86400 })),
	bpm: opt(num({ min: 1, max: 400 })),
	key: opt(str({ max: 32 })),
	members: arr(CollabMemberSchema, { max: 50 }),
	comments: arr(PinnedCommentSchema, { max: 200 }),
	tabEdits: arr(TabEditProposalSchema, { max: 100 }),
	assignments: arr(AssignedPracticeItemSchema, { max: 100 }),
	skillVerifications: arr(TeacherSkillVerificationSchema, { max: 100 }),
	bandBundles: arr(SharedBandBundleSchema, { max: 100 }),
	updatedAt: str({ min: 1, max: 64 }),
});

export const AddPinnedCommentInputSchema = obj({
	itemId: str({ min: 1, max: 120 }),
	takeId: opt(str({ max: 120 })),
	barNumber: opt(int({ min: 1, max: 2000 })),
	timestampSec: opt(num({ min: 0, max: 86400 })),
	authorName: str({ min: 1, max: 160 }),
	authorRole: CollabRoleSchema,
	text: str({ min: 1, max: 2000 }),
	authorship: opt(CompositionAuthorshipSchema),
});

export const ProposeTabEditInputSchema = obj({
	itemId: str({ min: 1, max: 120 }),
	barNumber: int({ min: 1, max: 2000 }),
	chordLabel: opt(str({ max: 120 })),
	originalAlphaTex: str({ max: 4000 }),
	proposedAlphaTex: str({ min: 1, max: 4000 }),
	note: str({ max: 1000 }),
	proposedBy: str({ min: 1, max: 160 }),
	proposedByRole: CollabRoleSchema,
	authorship: opt(CompositionAuthorshipSchema),
});

export const ResolveTabEditInputSchema = obj({
	itemId: str({ min: 1, max: 120 }),
	proposalId: str({ min: 1, max: 120 }),
	decision: oneOf("accepted", "kept-mine"),
	actorName: str({ min: 1, max: 160 }),
	actorRole: CollabRoleSchema,
});

export const AssignPracticeItemInputSchema = obj({
	itemId: str({ min: 1, max: 120 }),
	kind: AssignedPracticeKindSchema,
	title: str({ min: 1, max: 200 }),
	detail: str({ max: 600 }),
	startBar: opt(int({ min: 1, max: 2000 })),
	endBar: opt(int({ min: 1, max: 2000 })),
	targetBpm: opt(num({ min: 1, max: 400 })),
	assignedBy: str({ min: 1, max: 160 }),
	assignedByRole: CollabRoleSchema,
});

export const VerifySkillAsTeacherInputSchema = obj({
	itemId: str({ min: 1, max: 120 }),
	skillId: str({ min: 1, max: 120 }),
	verifiedBy: str({ min: 1, max: 160 }),
	verifiedByRole: CollabRoleSchema,
	summary: str({ min: 1, max: 500 }),
	takeId: opt(str({ max: 120 })),
	barRangeLabel: opt(str({ max: 120 })),
});

export const ShareBandBundleInputSchema = obj({
	itemId: str({ min: 1, max: 120 }),
	kind: SharedBundleKindSchema,
	title: str({ min: 1, max: 200 }),
	targetKey: opt(str({ max: 32 })),
	bpm: opt(num({ min: 1, max: 400 })),
	stemsSummary: opt(str({ max: 500 })),
	mixReportId: opt(str({ max: 120 })),
	notes: opt(str({ max: 1000 })),
	sharedBy: str({ min: 1, max: 160 }),
	sharedByRole: CollabRoleSchema,
});

export const StudioSnapshotSchema = obj({
	config: TomConfigSchema,
	onboardingCompleted: bool(),
	weeklyKey: str({ min: 1, max: 32 }),
	weeklyPlan: WeeklyRoutineSummarySchema,
	instruments: arr(InstrumentSchema, { max: 100 }),
	songs: arr(SongSchema, { max: 500 }),
	compositions: arr(CompositionSchema, { max: 200 }),
	references: arr(ReferenceSchema, { max: 500 }),
	skills: arr(SkillSchema, { max: 200 }),
	practiceLogs: arr(PracticeLogEntrySchema, { max: 1000 }),
	mixReports: arr(MixReportSchema, { max: 200 }),
	collabThreads: arr(CollabThreadSchema, { max: 100 }),
	studies: arr(StudyItemSchema, { max: 2000 }),
	topics: arr(
		obj({
			id: str({ min: 1, max: 120 }),
			title: str({ min: 1, max: 200 }),
			studyCount: int({ min: 0 }),
			studyIds: arr(str({ min: 1, max: 160 }), { max: 1000 }),
		}),
		{ max: 500 },
	),
	learnerUpdates: arr(LearnerUpdateSchema, { max: 500 }),
	toolHealth: ToolHealthReportSchema,
});

export type StudioSnapshot = Static<typeof StudioSnapshotSchema>;
export type ToolHealthReport = Static<typeof ToolHealthReportSchema>;
export type ToolHealthItem = Static<typeof ToolHealthItemSchema>;

export const ObsidianPreviewSchema = obj({
	vaultDir: str(),
	counts: obj({
		totalFiles: int({ min: 0 }),
		songs: int({ min: 0 }),
		compositions: int({ min: 0 }),
		references: int({ min: 0 }),
		drills: int({ min: 0 }),
		motifs: int({ min: 0 }),
		skills: int({ min: 0 }),
		genres: int({ min: 0 }),
		rhythmPatterns: int({ min: 0 }),
		chordGridBlocks: int({ min: 0 }),
	}),
	genreNames: arr(str(), { max: 200 }),
	warningsCount: int({ min: 0 }),
	warningSamples: arr(str(), { max: 20 }),
});

export type ObsidianPreviewSummary = Static<typeof ObsidianPreviewSchema>;

export const ObsidianImportSummarySchema = obj({
	vaultDir: str(),
	createdTotal: int({ min: 0 }),
	updatedTotal: int({ min: 0 }),
	warningsCount: int({ min: 0 }),
	snapshot: StudioSnapshotSchema,
});

export type ObsidianImportSummary = Static<typeof ObsidianImportSummarySchema>;

export const CreateSongInputSchema = obj({
	title: str({ min: 1, max: 200 }),
	artist: str({ min: 1, max: 200 }),
	instrumentId: opt(str({ max: 120 })),
	genreId: opt(str({ max: 120 })),
	state: SongStateSchema,
	key: str({ min: 1, max: 32 }),
	bpmCurrent: opt(num({ min: 1, max: 400 })),
	bpmTarget: opt(num({ min: 1, max: 400 })),
	sourceUrl: opt(str({ max: 1000 })),
	notes: opt(str({ max: 4000 })),
});

export const CreateReferenceInputSchema = obj({
	title: str({ min: 1, max: 200 }),
	artist: str({ min: 1, max: 200 }),
	purpose: ReferencePurposeSchema,
	genreId: opt(str({ max: 120 })),
	sourceUrl: opt(str({ max: 1000 })),
	notes: opt(str({ max: 4000 })),
});

export const CreateCompositionInputSchema = obj({
	title: str({ min: 1, max: 200 }),
	intention: str({ max: 1000 }),
	instrumentIds: arr(str({ min: 1, max: 120 }), { max: 20 }),
	key: str({ min: 1, max: 32 }),
	meter: str({ min: 1, max: 16 }),
	bpm: num({ min: 1, max: 400 }),
	lyrics: str({ max: 40000 }),
	chordNotes: opt(str({ max: 8000 })),
});

export const SaveCompositionVersionInputSchema = obj({
	compositionId: str({ min: 1, max: 120 }),
	lyrics: str({ max: 40000 }),
	chordNotes: opt(str({ max: 8000 })),
	melodyNotes: opt(str({ max: 8000 })),
	notes: opt(str({ max: 2000 })),
});

export const AddCompositionTakeInputSchema = obj({
	compositionId: str({ min: 1, max: 120 }),
	fileName: str({ min: 1, max: 300 }),
	durationSec: opt(num({ min: 0 })),
	notes: opt(str({ max: 1000 })),
});

export const AddStudyQuestionInputSchema = obj({
	compositionId: str({ min: 1, max: 120 }),
	question: str({ min: 1, max: 1000 }),
});

export const ToggleStudyQuestionInputSchema = obj({
	compositionId: str({ min: 1, max: 120 }),
	questionId: str({ min: 1, max: 120 }),
});

const StudyKindSchema = oneOf(...STUDY_KINDS);
const StudyStatusSchema = oneOf(...STUDY_STATUSES);
const CreatorKindSchema = oneOf("agent", "human");

export const StudyFileSchema = obj({ name: str({ min: 1, max: 80 }), content: str({ max: 600_000 }) });

export const RenderBlockSchema = obj({
	type: oneOf(...BLOCK_TYPES),
	title: opt(str({ max: 200 })),
	file: opt(str({ max: 80 })),
	entity: opt(obj({ collection: oneOf(...LINKABLE_COLLECTIONS), id: str({ min: 1, max: 120 }) })),
	view: opt(oneOf(...INSTRUMENT_VIEWS)),
	controls: opt(arr(oneOf(...PRACTICE_CONTROLS), { max: 4 })),
});

export const StudySpaceItemSchema = obj({
	id: str({ min: 1, max: 120 }),
	kind: StudyKindSchema,
	title: str({ min: 1, max: 300 }),
	status: StudyStatusSchema,
	creator: CreatorKindSchema,
	editedByPerson: bool(),
	revisionCount: int({ min: 1 }),
	updatedAt: str({ max: 64 }),
	accepted: opt(
		obj({
			id: str({ max: 32 }),
			creator: CreatorKindSchema,
			createdAt: str({ max: 64 }),
			files: arr(StudyFileSchema, { max: 24 }),
			blocks: arr(RenderBlockSchema, { max: 64 }),
			changedFiles: arr(str({ max: 80 }), { max: 24 }),
			reason: opt(str({ max: 4000 })),
			uncertainty: opt(str({ max: 4000 })),
		}),
	),
	pending: opt(obj({ id: str({ max: 32 }), creator: CreatorKindSchema, reason: opt(str({ max: 4000 })) })),
	pinnedVisuals: arr(obj({ id: str({ min: 1, max: 120 }), html: str({ max: 600_000 }) }), { max: 20 }),
});

export const TopicSpaceSchema = obj({
	topic: obj({
		id: str({ min: 1, max: 120 }),
		title: str({ min: 1, max: 300 }),
		request: str({ max: 8000 }),
		createdAt: str({ max: 64 }),
		instrumentIds: arr(str({ max: 120 }), { max: 20 }),
	}),
	sources: arr(
		obj({ id: str({ max: 120 }), url: str({ max: 2000 }), note: str({ max: 2000 }), accessedAt: str({ max: 64 }) }),
		{ max: 200 },
	),
	items: arr(StudySpaceItemSchema, { max: 500 }),
	missing: arr(obj({ id: str({ max: 120 }), message: str({ max: 2000 }) }), { max: 500 }),
	heldSkillIds: arr(str({ max: 120 }), { max: 1000 }),
	checks: arr(
		obj({ studyId: str({ max: 120 }), revisionId: str({ max: 32 }), date: str({ max: 64 }), passed: opt(bool()) }),
		{ max: 500 },
	),
});

export type TopicSpace = Static<typeof TopicSpaceSchema>;
export type StudySpaceItem = Static<typeof StudySpaceItemSchema>;
export type RenderBlockData = Static<typeof RenderBlockSchema>;

export const LibraryIndexSchema = obj({
	studies: arr(
		obj({
			id: str({ min: 1, max: 120 }),
			kind: StudyKindSchema,
			title: str({ min: 1, max: 300 }),
			status: StudyStatusSchema,
			creator: CreatorKindSchema,
			editedByPerson: bool(),
			revisionCount: int({ min: 1 }),
			acceptedRevision: opt(str({ max: 32 })),
			pendingRevision: opt(str({ max: 32 })),
			decidedBy: opt(str({ max: 200 })),
			decidedAt: opt(str({ max: 64 })),
			files: arr(str({ max: 120 }), { max: 24 }),
			topicIds: arr(str({ max: 120 }), { max: 100 }),
			itemJson: str({ max: 400_000 }),
		}),
		{ max: 2000 },
	),
	invalid: arr(obj({ id: str({ max: 120 }), message: str({ max: 2000 }) }), { max: 2000 }),
	learnerFiles: arr(str({ max: 120 }), { max: 50 }),
});

export type LibraryIndex = Static<typeof LibraryIndexSchema>;

export const AnswerStudyCheckInputSchema = obj({
	studyId: str({ min: 1, max: 120 }),
	revision: str({ min: 1, max: 32 }),
	response: str({ max: 2000 }),
	choiceIndex: opt(int({ min: 0, max: 50 })),
	passed: opt(bool()),
});

export const AnswerStudyCheckResultSchema = obj({ passed: opt(bool()), answerIndex: opt(int({ min: 0 })) });

export const TranscribeRecordingInputSchema = obj({
	take: opt(str({ min: 1, max: 4000 })),
	songId: opt(TopicIdSchema),
	part: opt(oneOf("audio", "vocals", "drums", "bass", "guitar", "piano", "other")),
	instrument: opt(oneOf("guitar", "piano", "bass", "any")),
	bpm: opt(num({ min: 20, max: 400 })),
});

export const TranscribeRecordingResultSchema = obj({
	source: str({ max: 80 }),
	engine: str({ max: 80 }),
	elapsedSec: num({ min: 0 }),
	durationSec: num({ min: 0 }),
	beatSource: str({ max: 20 }),
	bpm: num({ min: 1, max: 400 }),
	beatsPerBar: int({ min: 1 }),
	barCount: int({ min: 1 }),
	noteCount: int({ min: 0 }),
	notes: arr(
		obj({ at: num({ min: 0 }), sec: num({ min: 0 }), pitch: str({ max: 8 }), midi: int({ min: 0, max: 127 }) }),
		{
			max: 1000,
		},
	),
	notesLeftOut: int({ min: 0 }),
	alphaTex: str({ max: 30_000 }),
	caveat: str({ max: 1000 }),
});

export const TomStudio = tomPlugin.remote("studio", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: opt(PersonId) }),
	state: {
		snapshot: whileFollowed(StudioSnapshotSchema),
	},
	methods: {
		saveConfig: method(TomConfigSchema, StudioSnapshotSchema),
		saveInstrument: method(
			obj({
				id: opt(str({ max: 120 })),
				name: str({ min: 1, max: 160 }),
				family: InstrumentFamilySchema,
				tuning: opt(str({ max: 120 })),
			}),
			StudioSnapshotSchema,
		),
		createSong: method(CreateSongInputSchema, StudioSnapshotSchema),
		createReference: method(CreateReferenceInputSchema, StudioSnapshotSchema),
		createComposition: method(CreateCompositionInputSchema, StudioSnapshotSchema),
		saveCompositionVersion: method(SaveCompositionVersionInputSchema, StudioSnapshotSchema),
		addCompositionTake: method(AddCompositionTakeInputSchema, StudioSnapshotSchema),
		addStudyQuestion: method(AddStudyQuestionInputSchema, StudioSnapshotSchema),
		toggleStudyQuestion: method(ToggleStudyQuestionInputSchema, StudioSnapshotSchema),
		saveMixReport: method(MixReportSchema, StudioSnapshotSchema),
		analyzeMixBounce: method(AnalyzeMixBounceInputSchema, StudioSnapshotSchema),
		linkMixStudy: method(LinkMixStudyInputSchema, StudioSnapshotSchema),
		recordPracticeLog: method(RecordPracticeLogInputSchema, StudioSnapshotSchema),
		updateSkillStatus: method(UpdateSkillStatusInputSchema, StudioSnapshotSchema),
		addPinnedComment: method(AddPinnedCommentInputSchema, StudioSnapshotSchema),
		proposeTabEdit: method(ProposeTabEditInputSchema, StudioSnapshotSchema),
		resolveTabEdit: method(ResolveTabEditInputSchema, StudioSnapshotSchema),
		assignPracticeItem: method(AssignPracticeItemInputSchema, StudioSnapshotSchema),
		verifySkillAsTeacher: method(VerifySkillAsTeacherInputSchema, StudioSnapshotSchema),
		shareBandBundle: method(ShareBandBundleInputSchema, StudioSnapshotSchema),
		scanObsidian: method(obj({ vaultDir: str({ min: 1, max: 1000 }) }), ObsidianPreviewSchema),
		importObsidian: method(obj({ vaultDir: str({ min: 1, max: 1000 }) }), ObsidianImportSummarySchema),
		runHealthCheck: method(obj({}), ToolHealthReportSchema),
		refresh: method(obj({}), StudioSnapshotSchema),
		acceptStudy: method(StudyDecisionInputSchema, StudyItemSchema),
		editStudy: method(EditStudyInputSchema, StudyItemSchema),
		dropStudy: method(StudyDecisionInputSchema, StudyItemSchema),
		decideStudies: method(StudyBatchDecisionInputSchema, StudyBatchDecisionResultSchema),
		readStudyRevision: method(ReadStudyRevisionInputSchema, StudyRevisionContentSchema),
		decideLearnerUpdate: method(LearnerUpdateDecisionInputSchema, LearnerUpdateSchema),
		agentReadContext: method(AgentContextInputSchema, AgentContextResultSchema),
		agentCreateTopic: method(AgentCreateTopicInputSchema, TopicSchema),
		agentProposeStudy: method(AgentProposeStudyInputSchema, AgentProposeStudyResultSchema),
		agentUpdateStudy: method(AgentUpdateStudyInputSchema, AgentUpdateStudyResultSchema),
		agentProposeLearnerUpdate: method(AgentLearnerUpdateInputSchema, AgentLearnerUpdateResultSchema),
		agentRecordPractice: method(AgentRecordPracticeInputSchema, AgentRecordPracticeResultSchema),
		agentOpenPractice: method(AgentOpenPracticeInputSchema, AgentOpenPracticeResultSchema),
		readPracticeSource: method(
			obj({
				studyId: opt(TopicIdSchema),
				revision: opt(str({ max: 32 })),
				songId: opt(TopicIdSchema),
				instrumentId: opt(TopicIdSchema),
				stage: StageTargetSchema,
			}),
			str({ max: 1_000_000 }),
		),
		readRhythmLibrary: method(obj({}), str({ max: 4_000_000 })),
		savePracticePattern: method(
			obj({ studyId: TopicIdSchema, revision: str({ min: 1, max: 32 }), pattern: str({ max: 600_000 }) }),
			nul(),
		),
		logPracticeRun: method(
			obj({
				runId: str({ min: 1, max: 120 }),
				studyId: TopicIdSchema,
				revision: str({ min: 1, max: 32 }),
				startedAt: str({ min: 1, max: 64 }),
				durationMin: num({ min: 0.1, max: 600 }),
				bpm: num({ min: 1, max: 400 }),
				clean: opt(bool()),
				reps: opt(int({ min: 0, max: 10_000 })),
				take: opt(
					obj({
						meanOffsetMs: num({ min: -2000, max: 2000 }),
						pocketPercent: num({ min: 0, max: 100 }),
						hits: int({ min: 1 }),
					}),
				),
				notes: opt(str({ max: 500 })),
			}),
			obj({
				entryId: str({ max: 200 }),
				duplicate: bool(),
				proposed: opt(obj({ studyId: str({ max: 120 }), revision: str({ max: 32 }) })),
			}),
		),
		proposeWeeklyPlan: method(obj({}), obj({ studyId: opt(str({ max: 120 })), revision: opt(str({ max: 32 })) })),
		readRoutines: method(obj({}), obj({ weeklyPlan: bool() })),
		setRoutines: method(obj({ weeklyPlan: bool() }), obj({ weeklyPlan: bool() })),
		readTopicSpace: method(obj({ topic: TopicIdSchema }), TopicSpaceSchema),
		readLibraryIndex: method(obj({}), LibraryIndexSchema),
		answerStudyCheck: method(AnswerStudyCheckInputSchema, AnswerStudyCheckResultSchema),
		transcribeRecording: method(TranscribeRecordingInputSchema, TranscribeRecordingResultSchema),
		agentCoachContext: method(obj({}), obj({ song: nullable(str()), stage: nullable(str()) })),
		agentStageState: method(obj({}), StageAgentResultSchema),
		agentStageCommand: method(StageCommandSchema, StageAgentResultSchema),
		agentReadScore: method(ReadScoreInputSchema, StageAgentResultSchema),
		agentVideoFrames: method(VideoFramesInputSchema, VideoFramesResultSchema),
		reviewDraft: method(
			obj({ songId: TopicIdSchema, text: str({ min: 1, max: 2000 }) }),
			obj({ session: WorkspaceId }),
		),
		agentProposeScoreFix: method(
			ScoreFixInputSchema,
			obj({ fix: str(), cardPlaced: bool(), changedLines: int({ min: 0 }) }),
		),
		agentProposeTab: method(
			TabProposalInputSchema,
			obj({
				fix: str(),
				cardPlaced: bool(),
				bars: int({ min: 0 }),
				tuning: opt(str()),
				chords: arr(str()),
				medianMs: num(),
				within50: num(),
			}),
		),
		readScoreFix: method(obj({ songId: TopicIdSchema, fix: str({ min: 1, max: 80 }) }), nullable(ScoreFixSchema)),
		decideScoreFix: method(
			obj({ songId: TopicIdSchema, fix: str({ min: 1, max: 80 }), accept: bool() }),
			ScoreFixSchema,
		),
	},
});

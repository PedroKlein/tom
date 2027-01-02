import {
	arr,
	bool,
	int,
	lit,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { tomAudioPlugin } from "./plugin.ts";

const PathSchema = str({ min: 1, max: 4000 });
const SourceKeySchema = str({ min: 1, max: 120 });

export const LearnStepSchema = oneOf("download", "import", "stems", "beats", "structure", "transcription");

export const LearnToolSchema = oneOf(
	"uv",
	"ffmpeg",
	"yt-dlp",
	"stem-separator",
	"allin1",
	"digital-ear",
	"basic-pitch",
	"beat-this",
);

export const TranscriptionInstrumentSchema = oneOf("guitar", "piano", "bass", "any");

export const TranscriptionSchema = obj({
	engine: str({ max: 80 }),
	source: str({ max: 40 }),
	coverage: map(num({ min: 0, max: 1 })),
	durationSec: num({ min: 0 }),
	elapsedSec: num({ min: 0 }),
	beatSource: oneOf("allin1", "beat_this", "librosa", "stated", "steady"),
	musicSpan: opt(obj({ startSec: num({ min: 0 }), endSec: num({ min: 0 }) })),
	key: opt(obj({ key: str({ min: 1, max: 8 }), confidence: num({ min: 0, max: 1 }) })),
	tuning: opt(obj({ tuning: str({ min: 1, max: 80 }), heard: bool() })),
	bpm: num({ min: 1, max: 400 }),
	beatsPerBar: int({ min: 1, max: 32 }),
	barCount: int({ min: 1 }),
	noteCount: int({ min: 1 }),
	alphaTex: str({ max: 2_000_000 }),
	syncPoints: arr(obj({ bar: int({ min: 1 }), timeSec: num({ min: 0 }) }), { max: 20_000 }),
	notes: arr(
		obj({
			startSec: num({ min: 0 }),
			endSec: num({ min: 0 }),
			midi: int({ min: 0, max: 127 }),
			velocity: int({ min: 0, max: 127 }),
		}),
		{ max: 100_000 },
	),
});

const FailureSchema = obj({
	ok: lit(false),
	unavailable: opt(bool()),
	message: str({ max: 4000 }),
	tool: opt(LearnToolSchema),
	installHint: opt(str({ max: 1000 })),
});

const StemPathsSchema = obj({
	vocals: PathSchema,
	drums: PathSchema,
	bass: PathSchema,
	guitar: PathSchema,
	piano: PathSchema,
	other: PathSchema,
});

export const LearnStepOutputSchema = obj({
	cached: opt(bool()),
	audioPath: opt(PathSchema),
	videoPath: opt(PathSchema),
	title: opt(str({ max: 500 })),
	artist: opt(str({ max: 500 })),
	durationSec: opt(num({ min: 0 })),
	backend: opt(str({ max: 80 })),
	model: opt(str({ max: 120 })),
	stems: opt(StemPathsSchema),
	bpm: opt(num({ min: 0 })),
	beatsPath: opt(PathSchema),
	beatCount: opt(num({ min: 0 })),
	downbeats: opt(arr(num({ min: 0 }), { max: 20_000 })),
	sections: opt(
		arr(obj({ label: str({ max: 120 }), rawLabel: str({ max: 120 }), startSec: num(), endSec: num() }), {
			max: 500,
		}),
	),
	transcription: opt(TranscriptionSchema),
});

export const LearnStepResultSchema = union([obj({ ok: lit(true), output: LearnStepOutputSchema }), FailureSchema]);

export const TranscribeResultSchema = union([
	obj({ ok: lit(true), transcription: TranscriptionSchema }),
	FailureSchema,
]);

/**
 * Tom Audio's cover pipeline, one step at a time, for Tom's server: it runs the local tools (yt-dlp, ffmpeg, a stem
 * separator, beat_this, allin1, basic-pitch) into `cacheDir`, transcribes a recording, aligns a written score to it and takes frames of a video, each file already confined by Tom's server. Only the server may hold it; Tom's server decides who may start a run.
 */
export const TomAudioCovers = tomAudioPlugin.remote("covers", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		layout: method(
			obj({ cacheDir: PathSchema, sourceUrl: opt(str({ min: 1, max: 4000 })), sourceKey: opt(SourceKeySchema) }),
			obj({ sourceKey: SourceKeySchema, sourceDir: PathSchema, exists: bool() }),
		),
		run: method(
			obj({
				job: str({ min: 1, max: 80 }),
				step: LearnStepSchema,
				cacheDir: PathSchema,
				sourceKey: SourceKeySchema,
				sourceUrl: opt(str({ min: 1, max: 4000 })),
				filePath: opt(PathSchema),
			}),
			LearnStepResultSchema,
		),
		transcribe: method(
			obj({
				job: str({ min: 1, max: 80 }),
				audioPath: PathSchema,
				beatsPath: opt(PathSchema),
				instrument: TranscriptionInstrumentSchema,
				bpm: opt(num({ min: 20, max: 400 })),
				title: str({ min: 1, max: 200 }),
			}),
			TranscribeResultSchema,
		),
		frames: method(
			obj({
				videoPath: PathSchema,
				times: arr(num({ min: 0 }), { min: 1, max: 6 }),
				crop: opt(
					obj({
						x: num({ min: 0, max: 1 }),
						y: num({ min: 0, max: 1 }),
						w: num({ min: 0.05, max: 1 }),
						h: num({ min: 0.05, max: 1 }),
					}),
				),
				width: int({ min: 160, max: 1280 }),
			}),
			obj({
				frames: arr(obj({ timeSec: num({ min: 0 }), data: str({ max: 3_000_000 }), mimeType: lit("image/jpeg") }), {
					max: 6,
				}),
			}),
		),
		align: method(
			obj({
				job: str({ min: 1, max: 80 }),
				audioPath: PathSchema,
				notes: arr(obj({ q: num({ min: 0 }), pitch: int({ min: 0, max: 127 }) }), { min: 1, max: 20_000 }),
				bpm: num({ min: 10, max: 400 }),
				endQuarter: num({ min: 0 }),
			}),
			union([
				obj({
					ok: lit(true),
					engine: str({ max: 200 }),
					quarterTimes: arr(obj({ quarter: num({ min: 0 }), timeSec: num({ min: 0 }) }), { max: 100_000 }),
					onsetErrorMs: obj({ median: num(), p90: num(), within50: num(), within100: num() }),
				}),
				obj({ ok: lit(false), message: str({ max: 4000 }) }),
			]),
		),
		cancel: method(obj({ job: str({ min: 1, max: 80 }) }), nul()),
	},
});

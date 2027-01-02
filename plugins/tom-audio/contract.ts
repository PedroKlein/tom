import { arr, bool, lit, method, nul, num, obj, oneOf, opt, Server, str, union } from "@earendil-works/pi-roam/v1";
import { tomAudioPlugin } from "./plugin.ts";

const PathSchema = str({ min: 1, max: 4000 });
const SourceKeySchema = str({ min: 1, max: 120 });

export const LearnStepSchema = oneOf("download", "import", "stems", "structure", "transcription");

export const LearnToolSchema = oneOf("uv", "ffmpeg", "yt-dlp", "stem-separator", "allin1", "digital-ear");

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
});

export const LearnStepResultSchema = union([
	obj({ ok: lit(true), output: LearnStepOutputSchema }),
	obj({
		ok: lit(false),
		unavailable: opt(bool()),
		message: str({ max: 4000 }),
		tool: opt(LearnToolSchema),
		installHint: opt(str({ max: 1000 })),
	}),
]);

/**
 * Tom Audio's cover pipeline, one step at a time, for Tom's server: it runs the local tools (yt-dlp, ffmpeg, a stem
 * separator, allin1) into `cacheDir`. Only the server may hold it; Tom's server decides who may start a run.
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
		cancel: method(obj({ job: str({ min: 1, max: 80 }) }), nul()),
	},
});

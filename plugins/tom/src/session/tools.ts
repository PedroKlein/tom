import { arr, bool, int, num, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import { answered, defineTool, type HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	CHORD_CARD_TOOL_NAME,
	COVER_PIPELINE_TOOL_NAME,
	LEARNHARNESS_CHECK_TOOL_NAME,
	MIX_DIAGNOSTIC_TOOL_NAME,
} from "./entries.ts";
import { assertMusicSessionGuardrail } from "./logic.ts";

const CoverPipelineStepSchema = obj({
	id: oneOf("yt_dlp", "allin1", "stems", "ffmpeg", "transcription", "self_check"),
	label: str({ min: 1, max: 120 }),
	detail: opt(str({ max: 200 })),
	status: oneOf("pending", "running", "done", "warn", "error"),
});

const CoverPipelineSectionScoreSchema = obj({
	label: str({ min: 1, max: 80 }),
	startBar: int({ min: 1 }),
	endBar: int({ min: 1 }),
	score: num({ min: 0, max: 1 }),
	flaggedBars: arr(int({ min: 1 }), { max: 200 }),
});

export const CoverPipelinePayloadSchema = obj({
	jobId: str({ min: 1, max: 120 }),
	songTitle: str({ min: 1, max: 200 }),
	artist: opt(str({ max: 200 })),
	sourceUrl: opt(str({ max: 1000 })),
	bpm: opt(num({ min: 20, max: 320 })),
	key: opt(str({ max: 32 })),
	status: oneOf("running", "done", "error"),
	steps: arr(CoverPipelineStepSchema, { min: 1, max: 12 }),
	sectionScores: arr(CoverPipelineSectionScoreSchema, { max: 64 }),
	flaggedBarsCount: int({ min: 0 }),
	stageTarget: opt(oneOf("guitar", "piano", "vocal")),
});

export const ChordProgressionCardSchema = obj({
	id: str({ min: 1, max: 120 }),
	title: str({ min: 1, max: 200 }),
	subtitle: opt(str({ max: 200 })),
	chords: arr(
		obj({
			symbol: str({ min: 1, max: 40 }),
			fingering: opt(str({ max: 80 })),
			note: opt(str({ max: 200 })),
			active: opt(bool()),
		}),
		{ min: 1, max: 16 },
	),
	alphaTex: opt(str({ max: 8000 })),
	tempoBpm: opt(num({ min: 30, max: 260 })),
	speedPercent: opt(int({ min: 25, max: 150 })),
	loopBars: opt(
		obj({
			startBar: int({ min: 1 }),
			endBar: int({ min: 1 }),
		}),
	),
});

export const LearnHarnessCheckCardSchema = obj({
	id: str({ min: 1, max: 120 }),
	title: str({ min: 1, max: 200 }),
	skillId: opt(str({ max: 120 })),
	prompt: str({ min: 1, max: 600 }),
	audioChords: opt(arr(str({ min: 1, max: 40 }), { max: 16 })),
	audioLabel: opt(str({ max: 120 })),
	options: arr(
		obj({
			id: str({ min: 1, max: 64 }),
			label: str({ min: 1, max: 400 }),
			explanation: opt(str({ max: 500 })),
		}),
		{ min: 2, max: 6 },
	),
	correctOptionId: str({ min: 1, max: 64 }),
	heldByDefault: opt(bool()),
});

const MetricProvenanceSchema = oneOf("measured", "estimate", "derived");

const MixDiagnosticMetricSchema = obj({
	value: num(),
	unit: opt(str({ max: 24 })),
	provenance: MetricProvenanceSchema,
});

export const MixDiagnosticCardSchema = obj({
	id: str({ min: 1, max: 120 }),
	title: opt(str({ max: 200 })),
	bouncePath: str({ min: 1, max: 1000 }),
	referencePath: opt(str({ max: 1000 })),
	integratedLufs: MixDiagnosticMetricSchema,
	truePeakDbtp: MixDiagnosticMetricSchema,
	stereoCorrelation: MixDiagnosticMetricSchema,
	topCallout: opt(
		obj({
			kind: oneOf("resonance", "dip", "clipping", "dc-offset", "mono-compatibility"),
			frequencyHz: opt(num({ min: 1, max: 48000 })),
			title: str({ min: 1, max: 200 }),
			detail: str({ min: 1, max: 500 }),
			deltaDb: opt(num()),
			severity: oneOf("info", "warn", "bad"),
			provenance: MetricProvenanceSchema,
		}),
	),
});

export const musicSessionTools: readonly HarnessTool[] = [
	defineTool({
		name: COVER_PIPELINE_TOOL_NAME,
		direct: true,
		description:
			"Reports live or completed progress of the YouTube cover pipeline (yt-dlp, allin1, 6-stem separation, ffmpeg, Audio+Video transcription, synthesis self-check) for inline display in the Music Session.",
		parameters: CoverPipelinePayloadSchema,
		structuredOutputSchema: CoverPipelinePayloadSchema,
		execute: async (args) => {
			assertMusicSessionGuardrail(args.songTitle, "cover pipeline songTitle");

			return Promise.resolve(answered(args));
		},
	}),
	defineTool({
		name: CHORD_CARD_TOOL_NAME,
		direct: true,
		description:
			"Displays a playable chord progression and engraved alphaTab mini-staff card inline in the Music Session. Never use to invent or suggest harmonies for a user's own composition.",
		parameters: ChordProgressionCardSchema,
		structuredOutputSchema: ChordProgressionCardSchema,
		execute: async (args) => {
			assertMusicSessionGuardrail(args.title, "chord card title");

			if (args.subtitle !== undefined) {
				assertMusicSessionGuardrail(args.subtitle, "chord card subtitle");
			}

			return Promise.resolve(answered(args));
		},
	}),
	defineTool({
		name: LEARNHARNESS_CHECK_TOOL_NAME,
		direct: true,
		description:
			"Displays an interactive LearnHarness ear or theory check card inline in the Music Session with audio playback and Mark Held confirmation.",
		parameters: LearnHarnessCheckCardSchema,
		structuredOutputSchema: LearnHarnessCheckCardSchema,
		execute: async (args) => {
			assertMusicSessionGuardrail(args.title, "LearnHarness check title");
			assertMusicSessionGuardrail(args.prompt, "LearnHarness check prompt");

			for (const option of args.options) {
				assertMusicSessionGuardrail(option.label, `LearnHarness option "${option.id}"`);
			}

			return Promise.resolve(answered(args));
		},
	}),
	defineTool({
		name: MIX_DIAGNOSTIC_TOOL_NAME,
		direct: true,
		description:
			"Displays a measured-only Mix Diagnostic summary card inline in the Music Session with explicit measured/derived/estimate provenance on every value.",
		parameters: MixDiagnosticCardSchema,
		structuredOutputSchema: MixDiagnosticCardSchema,
		execute: async (args) => Promise.resolve(answered(args)),
	}),
];

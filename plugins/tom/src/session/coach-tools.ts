import { arr, bool, int, num, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { chord, type PromptSection } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, type HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	ReadScoreInputSchema,
	ScoreFixInputSchema,
	StageAgentResultSchema,
	type StageCommandSchema,
	StageLayersSchema,
	TabProposalInputSchema,
	TomStudio,
	VideoFramesInputSchema,
	VideoFramesResultSchema,
} from "../../contract.ts";
import { COACH_TOOL_NAMES } from "./entries.ts";

type Command = Static<typeof StageCommandSchema>;

const COACH_ONLY =
	"Works only in a song's Coach chat, on the Stage the person has open; with no Stage open it changes nothing and says so. Use it only when the person asks for the change. Answers the Stage's new state.";

const StemSchema = oneOf("vocals", "drums", "bass", "guitar", "piano", "other");

async function command(input: Command, context: Parameters<typeof chord>[1]) {
	return answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentStageCommand(input, ctx), context));
}

function stageTool(
	name: string,
	description: string,
	parameters: ReturnType<typeof obj>,
	toCommand: (args: Record<string, unknown>) => Command,
): HarnessTool {
	return defineTool({
		name,
		direct: true,
		description: `${description} ${COACH_ONLY}`,
		parameters,
		structuredOutputSchema: StageAgentResultSchema,
		execute: async (args, _api, context) => command(toCommand(args), context),
	});
}

function picked(args: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
	return Object.fromEntries(keys.filter((key) => args[key] !== undefined).map((key) => [key, args[key]]));
}

export const coachTools: readonly HarnessTool[] = [
	defineTool({
		name: COACH_TOOL_NAMES.stageState,
		direct: true,
		replay: "safe",
		description:
			"Reads the open Stage of this song's Coach chat as it is this moment: which Stage, playing or paused, time, bar and section, loop, speed, stems and score views. Your prompt already has it as of your last step; read it again only after time has passed.",
		parameters: obj({}),
		structuredOutputSchema: StageAgentResultSchema,
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentStageState({}, ctx), context)),
	}),
	stageTool(
		COACH_TOOL_NAMES.seek,
		"Moves the playhead to a section (its id, or its label such as Chorus: the one playing now, else the next), a bar, or a time in seconds. Give exactly one.",
		obj({ section: opt(str({ min: 1, max: 120 })), bar: opt(int({ min: 1 })), timeSec: opt(num({ min: 0 })) }),
		(args) => ({ op: "seek", ...picked(args, ["section", "bar", "timeSec"]) }),
	),
	stageTool(COACH_TOOL_NAMES.play, "Starts playback from the playhead.", obj({}), () => ({ op: "play" })),
	stageTool(COACH_TOOL_NAMES.pause, "Pauses playback.", obj({}), () => ({ op: "pause" })),
	stageTool(
		COACH_TOOL_NAMES.loop,
		"Loops a section (its id, or its label: the one playing now, else the next) or a bar range (startBar to endBar, both included) and moves the playhead to its start.",
		obj({
			section: opt(str({ min: 1, max: 120 })),
			startBar: opt(int({ min: 1 })),
			endBar: opt(int({ min: 1 })),
		}),
		(args) => ({ op: "loop", ...picked(args, ["section", "startBar", "endBar"]) }),
	),
	stageTool(COACH_TOOL_NAMES.clearLoop, "Turns the loop off.", obj({}), () => ({ op: "clear-loop" })),
	stageTool(
		COACH_TOOL_NAMES.speed,
		"Sets the playback speed in percent of the original, 50 to 150, without changing pitch.",
		obj({ percent: int({ min: 50, max: 150 }) }),
		(args) => ({ op: "speed", ...picked(args, ["percent"]) }),
	),
	stageTool(
		COACH_TOOL_NAMES.stem,
		"Changes one stem of the recording (vocals, drums, bass, guitar, piano or other): its gain 0 to 100, muted, or solo (while any stem is soloed only soloed ones sound). Leave out what stays.",
		obj({
			stem: StemSchema,
			gain: opt(int({ min: 0, max: 100 })),
			muted: opt(bool()),
			solo: opt(bool()),
		}),
		(args) => ({ op: "stem", ...picked(args, ["stem", "gain", "muted", "solo"]) }),
	),
	stageTool(
		COACH_TOOL_NAMES.scoreView,
		"Switches score views on or off: standardStaff, tab, chordSymbols, romanNumerals, fingerings, lyrics. Leave out what stays.",
		StageLayersSchema,
		(args) => ({ op: "layers", layers: args }),
	),
	defineTool({
		name: COACH_TOOL_NAMES.readScore,
		direct: true,
		replay: "safe",
		description:
			"Reads this song's draft transcription (alphaTex, one bar per line, numbered for you) before you correct it. Only for a song learned from a recording.",
		parameters: ReadScoreInputSchema,
		structuredOutputSchema: StageAgentResultSchema,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentReadScore(args, ctx), context)),
	}),
	defineTool({
		name: COACH_TOOL_NAMES.videoFrames,
		direct: true,
		replay: "safe",
		description:
			"Look at frames of this song's learned video at given times in seconds (up to 6). Optional crop: x/y/w/h fractions of the frame; width defaults 960. No path input: only this Coach's song's own media. For a requested draft review, inspect the fretting hand and open strings, read tom_read_score, compare tom_transcribe_recording, then propose corrections with tom_propose_score_fix for the person to accept. Never invent music.",
		parameters: VideoFramesInputSchema,
		structuredOutputSchema: VideoFramesResultSchema,
		execute: async (args, _api, context) => {
			const result = await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentVideoFrames(args, ctx), context);

			return {
				output: [
					...result.frames.map((frame) => ({
						type: "image" as const,
						data: frame.data,
						mimeType: frame.mimeType,
					})),
					{ type: "text" as const, text: result.message },
				],
				structuredOutput: result,
			};
		},
	}),
	defineTool({
		name: COACH_TOOL_NAMES.proposeScoreFix,
		direct: true,
		description:
			"Proposes a correction of this song's draft transcription, from what the recording plays: wrong notes, octaves or rhythm. Optional tuning names six open strings with octaves, highest first (E4 C4 G3 D3 A2 E2); include it to change song.tuning, which drives the Stage's fingering. Each edit replaces its old text, which must occur exactly once in the score as it is now, with new text. Shows the person a card with the diff; nothing is written until they accept it, and you cannot accept it. " +
			"Only for a song learned from a recording, never for the person's own compositions, and never to add or change notes the recording doesn't play.",
		parameters: ScoreFixInputSchema,
		structuredOutputSchema: obj({ fix: str(), cardPlaced: bool(), changedLines: int({ min: 0 }) }),
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentProposeScoreFix(args, ctx), context)),
	}),
	defineTool({
		name: COACH_TOOL_NAMES.proposeTab,
		direct: true,
		description:
			"Proposes replacing this song's draft with a tab the person gave you, aligned to the song's recording so the Stage follows the video. " +
			'From a screenshot, photo or PDF, read the tab yourself and write it as alphaTex (format alphatex): a \\tuning line with six open strings highest first (e.g. \\tuning (E4 C4 G3 D3 A2 E2)), \\staff {score tabs}, then bars of fret.string notes with durations, and the chord names the tab shows as {ch "Em"} on their beats; a file\'s content as is (musicxml text, or guitarpro bytes in base64), with track when it has several. ' +
			"Tom reads it, aligns its notes to the recording (dynamic time warping, a few seconds) and shows the person a card with the bars, chords, tuning and how close the alignment landed; nothing is written until they accept. It answers alphaTex errors with line and column: fix them and call again. " +
			"Only for a tab the person gave you of a song learned from a recording; never fetch tabs from Songsterr or any site that forbids automated access, and never for the person's own compositions.",
		parameters: TabProposalInputSchema,
		structuredOutputSchema: obj({
			fix: str(),
			cardPlaced: bool(),
			bars: int({ min: 0 }),
			tuning: opt(str()),
			chords: arr(str()),
			medianMs: num(),
			within50: num(),
		}),
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentProposeTab(args, ctx), context)),
	}),
];

interface CoachContext {
	readonly song: string | null;
	readonly stage: string | null;
}

// Rendered before every request, so the Coach knows the song and the open Stage without being told; both sections of
// one request share one read. The Stage's section is sent again only when the Stage moved.
export function coachSections(): PromptSection[] {
	const pass = new WeakMap<object, Promise<CoachContext>>();

	const read = async (input: object, context: Parameters<typeof chord>[1]): Promise<CoachContext> => {
		let value = pass.get(input);

		if (value === undefined) {
			value = chord(async (ctx) => (await ctx.get(TomStudio, {})).agentCoachContext({}, ctx), context);
			pass.set(input, value);
		}

		return value;
	};

	return [
		{ key: "tom_song", render: async (input, context) => (await read(input, context)).song ?? undefined },
		{ key: "tom_stage", render: async (input, context) => (await read(input, context)).stage ?? undefined },
	];
}

import { arr, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, type HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { TomStudio, TranscribeRecordingInputSchema, TranscribeRecordingResultSchema } from "../../contract.ts";
import {
	AgentContextInputSchema,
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
	RenderBlockSchema,
	StudyFileSchema,
	StudyKindSchema,
	TopicSchema,
} from "../agent/schemas.ts";
import { formatExamples } from "../examples/index.ts";
import { STUDY_TOOL_NAMES } from "./entries.ts";

const HUMAN_ONLY =
	"Never write, rewrite or suggest lyrics, melodies or harmonies for the person's own compositions; a question from a composition becomes general study of the concept, never a passage for it.";

const FORMAT = `Read ${STUDY_TOOL_NAMES.formatExamples} before your first proposal of a kind.`;

const FormatExampleSchema = obj({
	kind: StudyKindSchema,
	title: str(),
	note: str(),
	uncertainty: opt(str()),
	files: arr(StudyFileSchema),
	blocks: arr(RenderBlockSchema),
});

export const studyTools: readonly HarnessTool[] = [
	defineTool({
		name: STUDY_TOOL_NAMES.formatExamples,
		direct: true,
		replay: "safe",
		description:
			"Shows one or two hidden examples of a study item kind (genre, rhythm, technique, ear, vocabulary, skill-path, probe, explanation, plan, visual): its files, render blocks and a note on how it was tailored. " +
			"They teach the format only: never copy them into the library, never offer them as a curriculum, and never treat them as musical authority.",
		parameters: obj({ kind: StudyKindSchema }),
		structuredOutputSchema: obj({ examples: arr(FormatExampleSchema) }),
		execute: async ({ kind }) =>
			Promise.resolve(
				answered({ examples: structuredClone(formatExamples(kind)) as Static<typeof FormatExampleSchema>[] }),
			),
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.readContext,
		direct: true,
		replay: "safe",
		description:
			"Reads what Tom knows about the person before you propose material: instruments, language and note/chord conventions, enabled domains, profile and goals (with revisions), held skills with evidence, practice and probe results in a date range (default the last 30 days), repertoire, a topic with its sources and items, accepted, pending and dropped items. " +
			"Unknown ability stays unknown: ask for a short probe instead of guessing. Never propose a dropped item again.",
		parameters: AgentContextInputSchema,
		structuredOutputSchema: str(),
		execute: async (args, _api, context) => {
			const result = await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentReadContext(args, ctx), context);

			return answered(JSON.stringify(result));
		},
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.createTopic,
		direct: true,
		description:
			"Makes an empty topic for a request the person wants to keep studying (for example “Partido alto on nylon guitar”): a title, their request in their words and the instrument ids from the context. From a home request, starts the topic session and leaves a link here: when continued is true, end this home turn immediately; the topic agent handles the request. Otherwise its id goes to the proposal tools. " +
			HUMAN_ONLY,
		parameters: AgentCreateTopicInputSchema,
		structuredOutputSchema: TopicSchema,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentCreateTopic(args, ctx), context)),
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.proposeStudy,
		direct: true,
		description:
			"Proposes a new study item in a topic: its kind, title, files (the kind's payload file plus scores .alphatex/.musicxml, .md, .json or .html) and ordered render blocks, the person's request, evidence references from the context (cite practice as measured only when Tom measured it), sources (ids or new links with a note and access date) or an uncertainty note. " +
			"Tom writes it as a proposal and shows the person a card with Accept, Edit and Drop; you cannot accept it yourself. " +
			`${FORMAT} ${HUMAN_ONLY}`,
		parameters: AgentProposeStudyInputSchema,
		structuredOutputSchema: AgentProposeStudyResultSchema,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentProposeStudy(args, ctx), context)),
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.updateStudy,
		direct: true,
		description:
			"Proposes a new revision of a study item (an adaptation after practice, a fix the person asked for): the item id, the accepted revision you based it on (null when none is accepted yet), the full new files and blocks, and the reason with evidence. " +
			"The accepted revision stays as it is until the person accepts the new one; a stale accepted revision is refused with what changed. Answers the diff. " +
			HUMAN_ONLY,
		parameters: AgentUpdateStudyInputSchema,
		structuredOutputSchema: AgentUpdateStudyResultSchema,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentUpdateStudy(args, ctx), context)),
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.proposeLearnerUpdate,
		direct: true,
		description:
			"Proposes a change to the person's profile (the whole new profile), instrument (name, family, optional tuning, expectedRevision 0) or goals (only the goals to add or change, by id; set a finished goal's status to done instead of leaving it out), with the revision you read from the context and the reason. Nothing changes until the person accepts it; never invent evidence.",
		parameters: AgentLearnerUpdateInputSchema,
		structuredOutputSchema: AgentLearnerUpdateResultSchema,
		execute: async (args, _api, context) =>
			answered(
				await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentProposeLearnerUpdate(args, ctx), context),
			),
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.recordPractice,
		direct: true,
		description:
			"Appends practice the person told you about to the practice log (source human-reported): a run id you choose once per run (a retry with the same id is not recorded twice), the instrument, start time, duration, and what they reported (reps, clean and failed BPMs, a check result) against an accepted study revision. " +
			"Record only what they said: never estimate a BPM, never record measured results (Tom's practice screens do), and this never marks a skill as held.",
		parameters: AgentRecordPracticeInputSchema,
		structuredOutputSchema: AgentRecordPracticeResultSchema,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentRecordPractice(args, ctx), context)),
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.openPractice,
		direct: true,
		description:
			"Offers the person an accepted study revision in a practice screen (guitar-stage, piano-stage, vocal-stage or rhythm-lab) on one of their instruments: Tom shows a card that opens it when they choose to (audio and MIDI ask for their consent there).",
		parameters: AgentOpenPracticeInputSchema,
		structuredOutputSchema: AgentOpenPracticeResultSchema,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).agentOpenPractice(args, ctx), context)),
	}),
	defineTool({
		name: STUDY_TOOL_NAMES.transcribeRecording,
		direct: true,
		replay: "safe",
		description:
			"Transcribes a recording into notes and a draft alphaTex score with basic-pitch, on this machine: either a take the person sent (take: the path its chip gave you, inside the recordings' takes folder) or a learned song (songId, with part audio or a stem, aligned to the song's beats). " +
			"Other paths are refused. Give bpm when the person told you their tempo; instrument narrows the pitch range. It takes a few seconds (longer the first time, while uv fetches basic-pitch). " +
			"Use the result to chart and explain what they played (pitches, rhythm, where it wavers), and say it is an automatic draft. Transcribing their own take is allowed; " +
			HUMAN_ONLY,
		parameters: TranscribeRecordingInputSchema,
		structuredOutputSchema: TranscribeRecordingResultSchema,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(TomStudio, {})).transcribeRecording(args, ctx), context)),
	}),
];

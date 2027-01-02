import type { JsonValue } from "@earendil-works/pi-roam/v1";
import { tomPlugin } from "../../plugin.ts";
import type { ChordProgressionCardData, LearnHarnessCheckCardData, MixDiagnosticCardData } from "./types.ts";

export const COVER_PIPELINE_TOOL_NAME = "tom_cover_pipeline";
export const CHORD_CARD_TOOL_NAME = "tom_show_chord_card";
export const LEARNHARNESS_CHECK_TOOL_NAME = "tom_show_learnharness_check";
export const MIX_DIAGNOSTIC_TOOL_NAME = "tom_show_mix_diagnostic";

export type ChordProgressionEntryData = ChordProgressionCardData & Record<string, JsonValue>;
export type LearnHarnessCheckEntryData = LearnHarnessCheckCardData & Record<string, JsonValue>;
export type MixDiagnosticEntryData = MixDiagnosticCardData & Record<string, JsonValue>;

export const ChordProgressionEntry = tomPlugin.entry<ChordProgressionEntryData>("chord-progression-card");
export const LearnHarnessCheckEntry = tomPlugin.entry<LearnHarnessCheckEntryData>("learnharness-check-card");
export const MixDiagnosticEntry = tomPlugin.entry<MixDiagnosticEntryData>("mix-diagnostic-card");

export const STUDY_TOOL_NAMES = {
	formatExamples: "tom_format_examples",
	readContext: "tom_read_context",
	createTopic: "tom_create_topic",
	proposeStudy: "tom_propose_study",
	updateStudy: "tom_update_study",
	proposeLearnerUpdate: "tom_propose_learner_update",
	recordPractice: "tom_record_practice",
	openPractice: "tom_open_practice",
	transcribeRecording: "tom_transcribe_recording",
} as const;

export const COACH_TOOL_NAMES = {
	stageState: "tom_stage_state",
	seek: "tom_stage_seek",
	play: "tom_stage_play",
	pause: "tom_stage_pause",
	loop: "tom_stage_loop",
	clearLoop: "tom_stage_clear_loop",
	speed: "tom_stage_speed",
	stem: "tom_stage_stem",
	scoreView: "tom_stage_score_view",
	readScore: "tom_read_score",
	proposeScoreFix: "tom_propose_score_fix",
	videoFrames: "tom_video_frames",
	proposeTab: "tom_propose_tab",
} as const;

export interface ScoreFixEntryData extends Record<string, JsonValue> {
	readonly songId: string;
	readonly fix: string;
	readonly title: string;
}

export const ScoreFixEntry = tomPlugin.entry<ScoreFixEntryData>("score-fix");

export interface StudyProposalEntryData extends Record<string, JsonValue> {
	readonly studyId: string;
	readonly revision: string;
	readonly title: string;
	readonly kind: string;
}

export interface LearnerUpdateEntryData extends Record<string, JsonValue> {
	readonly updateId: string;
	readonly target: string;
	readonly reason: string;
}

export interface PracticeOpenEntryData extends Record<string, JsonValue> {
	readonly studyId: string;
	readonly revision: string;
	readonly title: string;
	readonly target: string;
	readonly instrumentId: string;
	readonly instrumentName: string;
}

export const StudyProposalEntry = tomPlugin.entry<StudyProposalEntryData>("study-proposal");
export const LearnerUpdateEntry = tomPlugin.entry<LearnerUpdateEntryData>("learner-update");
export const PracticeOpenEntry = tomPlugin.entry<PracticeOpenEntryData>("practice-open");

export interface TopicContinuationData extends Record<string, JsonValue> {
	readonly topicId: string;
	readonly title: string;
	readonly sessionId: string;
}
export const TopicContinuationEntry = tomPlugin.entry<TopicContinuationData>("topic-continuation");

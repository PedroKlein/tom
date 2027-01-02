import type {
	LibraryIndex,
	ObsidianImportSummary,
	ObsidianPreviewSummary,
	StudioSnapshot,
	ToolHealthReport,
	TopicSpace,
} from "../../contract.ts";
import type {
	AddPinnedCommentInput,
	AssignPracticeItemInput,
	ProposeTabEditInput,
	ResolveTabEditInput,
	ShareBandBundleInput,
	VerifySkillAsTeacherInput,
} from "../collab/types.ts";
import type { TomConfig } from "../config/index.ts";
import type {
	InstrumentFamily,
	MixReport,
	PracticeLogBlock,
	ReferencePurpose,
	SkillEvidenceKind,
	SkillStatus,
	SongState,
} from "../domain/index.ts";
import type { StageKind } from "../stages/index.ts";
import type { TomViewId } from "./route.ts";
import type { DecideStudies } from "./session/ProposalList.tsx";
import type { StudyCardActions } from "./session/StudyCards.tsx";

export interface PracticeRunInput {
	readonly runId: string;
	readonly studyId: string;
	readonly revision: string;
	readonly startedAt: string;
	readonly durationMin: number;
	readonly bpm: number;
	readonly clean?: boolean;
	readonly reps?: number;
	readonly take?: { readonly meanOffsetMs: number; readonly pocketPercent: number; readonly hits: number };
	readonly notes?: string;
}

export interface StudioActions {
	readonly navigate: (view: TomViewId) => void;
	readonly openTopic: (topicId: string) => void;
	readonly openTopicChat: (topicId: string) => void;
	readonly readTopicSpace: (topicId: string) => Promise<TopicSpace>;
	readonly readLibraryIndex: () => Promise<LibraryIndex>;
	readonly readPracticeSource: (input: {
		readonly studyId?: string;
		readonly revision?: string;
		readonly songId?: string;
		readonly instrumentId?: string;
		readonly stage: StageKind;
	}) => Promise<string>;
	readonly readRhythmLibrary: () => Promise<string>;
	readonly logPracticeRun: (input: PracticeRunInput) => Promise<{
		readonly entryId: string;
		readonly duplicate: boolean;
		readonly proposed?: { readonly studyId: string; readonly revision: string };
	}>;
	readonly proposeWeeklyPlan: () => Promise<{ readonly studyId?: string; readonly revision?: string }>;
	readonly readRoutines: () => Promise<{ readonly weeklyPlan: boolean }>;
	readonly setRoutines: (weeklyPlan: boolean) => Promise<{ readonly weeklyPlan: boolean }>;
	readonly savePracticePattern: (input: {
		readonly studyId: string;
		readonly revision: string;
		readonly pattern: string;
	}) => Promise<null>;

	readonly answerStudyCheck: (input: {
		readonly studyId: string;
		readonly revision: string;
		readonly response: string;
		readonly choiceIndex?: number;
		readonly passed?: boolean;
	}) => Promise<{ readonly passed?: boolean; readonly answerIndex?: number }>;
	readonly openStage?: (stage?: StageKind, songId?: string | null) => void;
	readonly openRhythmLab?: (studyId?: string) => void;
	readonly openStudyPractice: (stage: StageKind, studyId: string, revision: string) => void;
	readonly saveConfig: (config: TomConfig) => Promise<StudioSnapshot>;
	readonly saveInstrument: (input: {
		readonly id?: string;
		readonly name: string;
		readonly family: InstrumentFamily;
		readonly tuning?: string;
	}) => Promise<StudioSnapshot>;
	readonly createSong: (input: {
		readonly title: string;
		readonly artist: string;
		readonly instrumentId?: string;
		readonly genreId?: string;
		readonly state: SongState;
		readonly key: string;
		readonly bpmCurrent?: number;
		readonly bpmTarget?: number;
		readonly sourceUrl?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly createReference: (input: {
		readonly title: string;
		readonly artist: string;
		readonly purpose: ReferencePurpose;
		readonly genreId?: string;
		readonly sourceUrl?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly createComposition: (input: {
		readonly title: string;
		readonly intention: string;
		readonly instrumentIds: readonly string[];
		readonly key: string;
		readonly meter: string;
		readonly bpm: number;
		readonly lyrics: string;
		readonly chordNotes?: string;
	}) => Promise<StudioSnapshot>;
	readonly saveCompositionVersion: (input: {
		readonly compositionId: string;
		readonly lyrics: string;
		readonly chordNotes?: string;
		readonly melodyNotes?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly addCompositionTake: (input: {
		readonly compositionId: string;
		readonly fileName: string;
		readonly durationSec?: number;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly addStudyQuestion: (input: {
		readonly compositionId: string;
		readonly question: string;
	}) => Promise<StudioSnapshot>;
	readonly toggleStudyQuestion: (input: {
		readonly compositionId: string;
		readonly questionId: string;
	}) => Promise<StudioSnapshot>;
	readonly saveMixReport: (report: MixReport) => Promise<StudioSnapshot>;
	readonly analyzeMixBounce: (input: {
		readonly bouncePath: string;
		readonly referencePath?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly linkMixStudy: (input: { readonly reportId: string; readonly studyId: string }) => Promise<StudioSnapshot>;
	readonly recordPracticeLog?: (input: {
		readonly date?: string;
		readonly instrumentId: string;
		readonly durationMin?: number;
		readonly weeklyKey?: string;
		readonly blocks: readonly PracticeLogBlock[];
		readonly endedOnEnjoyablePiece?: boolean;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly updateSkillStatus?: (input: {
		readonly skillId: string;
		readonly targetStatus: SkillStatus;
		readonly evidence?: {
			readonly kind: SkillEvidenceKind;
			readonly summary: string;
			readonly verifiedBy?: string;
			readonly date?: string;
		};
	}) => Promise<StudioSnapshot>;
	readonly addPinnedComment?: (input: AddPinnedCommentInput) => Promise<StudioSnapshot>;
	readonly proposeTabEdit?: (input: ProposeTabEditInput) => Promise<StudioSnapshot>;
	readonly resolveTabEdit?: (input: ResolveTabEditInput) => Promise<StudioSnapshot>;
	readonly assignPracticeItem?: (input: AssignPracticeItemInput) => Promise<StudioSnapshot>;
	readonly verifySkillAsTeacher?: (input: VerifySkillAsTeacherInput) => Promise<StudioSnapshot>;
	readonly shareBandBundle?: (input: ShareBandBundleInput) => Promise<StudioSnapshot>;
	readonly scanObsidian: (vaultDir: string) => Promise<ObsidianPreviewSummary>;
	readonly importObsidian: (vaultDir: string) => Promise<ObsidianImportSummary>;
	readonly runHealthCheck: () => Promise<ToolHealthReport>;
	readonly refresh: () => Promise<StudioSnapshot>;
	readonly decideStudies?: DecideStudies;
	readonly study?: StudyCardActions;
}

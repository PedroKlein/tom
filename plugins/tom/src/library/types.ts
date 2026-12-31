import type { InstrumentFamily, Skill } from "../domain/index.ts";

export const STUDY_KINDS = [
	"genre",
	"rhythm",
	"technique",
	"ear",
	"vocabulary",
	"skill-path",
	"probe",
	"explanation",
	"plan",
	"visual",
] as const;

export type StudyKind = (typeof STUDY_KINDS)[number];

export const STUDY_REVISION_STATES = ["proposed", "accepted", "dropped", "superseded"] as const;
export type StudyRevisionState = (typeof STUDY_REVISION_STATES)[number];

export const STUDY_STATUSES = ["proposed", "accepted", "dropped"] as const;
export type StudyStatus = (typeof STUDY_STATUSES)[number];

export const CREATOR_KINDS = ["agent", "human"] as const;
export type CreatorKind = (typeof CREATOR_KINDS)[number];

export interface StudyCreator {
	readonly kind: CreatorKind;
	readonly ref: string;
}

export const BLOCK_TYPES = [
	"score",
	"rhythm-grid",
	"instrument",
	"audio",
	"check",
	"text",
	"practice-controls",
	"visual",
	"link",
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

export const LINKABLE_COLLECTIONS = ["songs", "references", "instruments", "studies", "mix-reports"] as const;
export type LinkableCollection = (typeof LINKABLE_COLLECTIONS)[number];

export interface EntityRef {
	readonly collection: LinkableCollection;
	readonly id: string;
}

export const INSTRUMENT_VIEWS = ["fretboard", "keyboard"] as const;
export type InstrumentView = (typeof INSTRUMENT_VIEWS)[number];

export const PRACTICE_CONTROLS = ["tempo-ladder", "key-cycle"] as const;
export type PracticeControl = (typeof PRACTICE_CONTROLS)[number];

export interface RenderBlock {
	readonly type: BlockType;
	readonly title?: string;
	readonly file?: string;
	readonly entity?: EntityRef;
	readonly view?: InstrumentView;
	readonly controls?: readonly PracticeControl[];
}

export const EVIDENCE_KINDS = ["practice", "probe", "skill", "profile", "goal", "study", "song"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const EVIDENCE_SOURCES = ["measured", "human-reported", "agent-inferred"] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

export interface EvidenceRef {
	readonly kind: EvidenceKind;
	readonly id: string;
	readonly source: EvidenceSource;
	readonly at?: string;
	readonly revision?: string;
	readonly note?: string;
}

export interface StudyFileRecord {
	readonly name: string;
	readonly sha256: string;
}

export interface StudyDecision {
	readonly action: "accept" | "edit" | "drop";
	readonly by: string;
	readonly at: string;
}

export interface StudyRevision {
	readonly id: string;
	readonly createdAt: string;
	readonly creator: StudyCreator;
	readonly state: StudyRevisionState;
	readonly basedOn?: string;
	readonly files: readonly StudyFileRecord[];
	readonly blocks: readonly RenderBlock[];
	readonly sourceIds: readonly string[];
	readonly evidenceRefs: readonly EvidenceRef[];
	readonly uncertainty?: string;
	readonly reason?: string;
	readonly decision?: StudyDecision;
}

export interface StudyOrigin {
	readonly request: string;
	readonly requestRef?: string;
	readonly sessionId?: string;
	readonly conversationId?: string;
}

export interface StudyItem {
	readonly schemaVersion: 1;
	readonly id: string;
	readonly kind: StudyKind;
	readonly title: string;
	readonly purpose: "study";
	readonly status: StudyStatus;
	readonly instrumentIds: readonly string[];
	readonly skillIds: readonly string[];
	readonly creator: StudyCreator;
	readonly origin: StudyOrigin;
	readonly revisions: readonly StudyRevision[];
	readonly acceptedRevision?: string;
	readonly pendingRevision?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface StudyFile {
	readonly name: string;
	readonly content: string;
}

export interface Topic {
	readonly schemaVersion: 1;
	readonly id: string;
	readonly title: string;
	readonly request: string;
	readonly sessionId?: string;
	readonly instrumentIds: readonly string[];
	readonly studyIds: readonly string[];
	readonly revision: number;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface TopicSource {
	readonly id: string;
	readonly url: string;
	readonly note: string;
	readonly accessedAt: string;
}

export interface LearnerInstrumentProfile {
	readonly instrumentId: string;
	readonly comfortableRange?: string;
	readonly notes?: string;
}

export interface LearnerProfile {
	readonly schemaVersion: 1;
	readonly revision: number;
	readonly updatedAt?: string;
	readonly updatedBy?: string;
	readonly instruments: readonly LearnerInstrumentProfile[];
	readonly availableTime?: string;
	readonly accessibility?: string;
	readonly notes?: string;
}

export const GOAL_STATUSES = ["active", "paused", "done"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const GOAL_PRIORITIES = ["high", "normal", "low"] as const;
export type GoalPriority = (typeof GOAL_PRIORITIES)[number];

export interface LearnerGoal {
	readonly id: string;
	readonly text: string;
	readonly status: GoalStatus;
	readonly priority: GoalPriority;
	readonly deadline?: string;
	readonly createdAt: string;
}

export interface LearnerGoals {
	readonly schemaVersion: 1;
	readonly revision: number;
	readonly updatedAt?: string;
	readonly updatedBy?: string;
	readonly goals: readonly LearnerGoal[];
}

export const PROBE_GRADERS = ["app", "agent", "person"] as const;
export type ProbeGrader = (typeof PROBE_GRADERS)[number];

export interface ProbeEvaluation {
	readonly grader: ProbeGrader;
	readonly passed?: boolean;
	readonly score?: number;
	readonly reasoning?: string;
}

export interface ProbeOverride {
	readonly evaluation: ProbeEvaluation;
	readonly by: string;
	readonly at: string;
}

export interface ProbeResult {
	readonly id: string;
	readonly studyId: string;
	readonly revisionId: string;
	readonly question: string;
	readonly response: string;
	readonly date: string;
	readonly instrumentId?: string;
	readonly evaluation: ProbeEvaluation;
	readonly override?: ProbeOverride;
}

export interface LearnerSkills {
	readonly schemaVersion: 1;
	readonly revision: number;
	readonly skills: readonly Skill[];
}

export const LEARNER_UPDATE_TARGETS = ["profile", "goals", "instrument"] as const;
export type LearnerUpdateTarget = (typeof LEARNER_UPDATE_TARGETS)[number];

export const LEARNER_UPDATE_STATES = ["proposed", "accepted", "dropped"] as const;
export type LearnerUpdateState = (typeof LEARNER_UPDATE_STATES)[number];

export interface ProposedInstrument {
	readonly id: string;
	readonly name: string;
	readonly family: InstrumentFamily;
	readonly tuning?: string;
}

export type LearnerUpdateChange =
	| { readonly target: "instrument"; readonly instrument: ProposedInstrument }
	| {
			readonly target: "profile";
			readonly profile: Omit<LearnerProfile, "schemaVersion" | "revision" | "updatedAt" | "updatedBy">;
	  }
	| { readonly target: "goals"; readonly goals: readonly LearnerGoal[] };

export interface LearnerUpdate {
	readonly schemaVersion: 1;
	readonly id: string;
	readonly change: LearnerUpdateChange;
	readonly expectedRevision: number;
	readonly reason: string;
	readonly evidenceRefs: readonly EvidenceRef[];
	readonly agentRef: string;
	readonly state: LearnerUpdateState;
	readonly createdAt: string;
	readonly decision?: { readonly by: string; readonly at: string };
}

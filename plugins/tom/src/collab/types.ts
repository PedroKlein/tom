import type { CompositionAuthorship, SkillDomain } from "../domain/index.ts";

export type CollabMode = "async";

export const COLLAB_ROLES = ["owner", "editor", "teacher", "bandmate", "viewer"] as const;
export type CollabRole = (typeof COLLAB_ROLES)[number];

export const COLLAB_ITEM_KINDS = ["song", "composition"] as const;
export type CollabItemKind = (typeof COLLAB_ITEM_KINDS)[number];

export const TAB_EDIT_STATUSES = ["pending", "accepted", "kept-mine"] as const;
export type TabEditStatus = (typeof TAB_EDIT_STATUSES)[number];

export const ASSIGNED_PRACTICE_KINDS = ["focus-clip", "drill"] as const;
export type AssignedPracticeKind = (typeof ASSIGNED_PRACTICE_KINDS)[number];

export const ASSIGNED_PRACTICE_STATUSES = ["assigned", "added-to-plan", "completed"] as const;
export type AssignedPracticeStatus = (typeof ASSIGNED_PRACTICE_STATUSES)[number];

export const SHARED_BUNDLE_KINDS = ["transposed-chart", "mix-report"] as const;
export type SharedBundleKind = (typeof SHARED_BUNDLE_KINDS)[number];

export interface CollabMember {
	readonly id: string;
	readonly name: string;
	readonly role: CollabRole;
	readonly instrumentLabel?: string;
}

export interface PinnedCommentReply {
	readonly id: string;
	readonly authorName: string;
	readonly authorRole: CollabRole;
	readonly text: string;
	readonly createdAt: string;
	readonly authorship?: CompositionAuthorship;
}

export interface PinnedComment {
	readonly id: string;
	readonly itemId: string;
	readonly itemKind: CollabItemKind;
	readonly takeId?: string;
	readonly barNumber?: number;
	readonly timestampSec?: number;
	readonly authorName: string;
	readonly authorRole: CollabRole;
	readonly text: string;
	readonly replies: readonly PinnedCommentReply[];
	readonly resolved: boolean;
	readonly createdAt: string;
	readonly authorship?: CompositionAuthorship;
}

export interface TabEditProposal {
	readonly id: string;
	readonly itemId: string;
	readonly itemKind: CollabItemKind;
	readonly barNumber: number;
	readonly chordLabel?: string;
	readonly originalAlphaTex: string;
	readonly proposedAlphaTex: string;
	readonly note: string;
	readonly proposedBy: string;
	readonly proposedByRole: CollabRole;
	readonly status: TabEditStatus;
	readonly resolvedBy?: string;
	readonly resolvedAt?: string;
	readonly createdAt: string;
	readonly authorship?: CompositionAuthorship;
}

export interface AssignedPracticeItem {
	readonly id: string;
	readonly itemId: string;
	readonly kind: AssignedPracticeKind;
	readonly title: string;
	readonly detail: string;
	readonly startBar?: number;
	readonly endBar?: number;
	readonly targetBpm?: number;
	readonly assignedBy: string;
	readonly assignedByRole: CollabRole;
	readonly status: AssignedPracticeStatus;
	readonly createdAt: string;
}

export interface TeacherSkillVerification {
	readonly id: string;
	readonly skillId: string;
	readonly skillTitle: string;
	readonly domain: SkillDomain;
	readonly verifiedBy: string;
	readonly verifiedByRole: "teacher";
	readonly summary: string;
	readonly takeId?: string;
	readonly barRangeLabel?: string;
	readonly verifiedAt: string;
}

export interface SharedBandBundle {
	readonly id: string;
	readonly itemId: string;
	readonly kind: SharedBundleKind;
	readonly title: string;
	readonly targetKey?: string;
	readonly bpm?: number;
	readonly stemsSummary?: string;
	readonly mixReportId?: string;
	readonly notes?: string;
	readonly sharedBy: string;
	readonly sharedByRole: CollabRole;
	readonly createdAt: string;
}

export interface CollabThread {
	readonly mode: CollabMode;
	readonly itemId: string;
	readonly itemKind: CollabItemKind;
	readonly itemTitle: string;
	readonly takeLabel?: string;
	readonly durationSec?: number;
	readonly bpm?: number;
	readonly key?: string;
	readonly members: readonly CollabMember[];
	readonly comments: readonly PinnedComment[];
	readonly tabEdits: readonly TabEditProposal[];
	readonly assignments: readonly AssignedPracticeItem[];
	readonly skillVerifications: readonly TeacherSkillVerification[];
	readonly bandBundles: readonly SharedBandBundle[];
	readonly updatedAt: string;
}

export interface AddPinnedCommentInput {
	readonly itemId: string;
	readonly takeId?: string;
	readonly barNumber?: number;
	readonly timestampSec?: number;
	readonly authorName: string;
	readonly authorRole: CollabRole;
	readonly text: string;
	readonly authorship?: CompositionAuthorship;
	readonly now?: string;
}

export interface ProposeTabEditInput {
	readonly itemId: string;
	readonly barNumber: number;
	readonly chordLabel?: string;
	readonly originalAlphaTex: string;
	readonly proposedAlphaTex: string;
	readonly note: string;
	readonly proposedBy: string;
	readonly proposedByRole: CollabRole;
	readonly authorship?: CompositionAuthorship;
	readonly now?: string;
}

export interface ResolveTabEditInput {
	readonly itemId: string;
	readonly proposalId: string;
	readonly decision: "accepted" | "kept-mine";
	readonly actorName: string;
	readonly actorRole: CollabRole;
	readonly now?: string;
}

export interface AssignPracticeItemInput {
	readonly itemId: string;
	readonly kind: AssignedPracticeKind;
	readonly title: string;
	readonly detail: string;
	readonly startBar?: number;
	readonly endBar?: number;
	readonly targetBpm?: number;
	readonly assignedBy: string;
	readonly assignedByRole: CollabRole;
	readonly now?: string;
}

export interface VerifySkillAsTeacherInput {
	readonly itemId: string;
	readonly skillId: string;
	readonly verifiedBy: string;
	readonly verifiedByRole: CollabRole;
	readonly summary: string;
	readonly takeId?: string;
	readonly barRangeLabel?: string;
	readonly now?: string;
}

export interface ShareBandBundleInput {
	readonly itemId: string;
	readonly kind: SharedBundleKind;
	readonly title: string;
	readonly targetKey?: string;
	readonly bpm?: number;
	readonly stemsSummary?: string;
	readonly mixReportId?: string;
	readonly notes?: string;
	readonly sharedBy: string;
	readonly sharedByRole: CollabRole;
	readonly now?: string;
}

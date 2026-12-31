import type { Skill } from "../domain/index.ts";
import { applySkillTransition } from "../learnharness/skills-graph.ts";
import { assertAsyncOnlyMode, assertCollabCompositionGuardrail, assertCollabPermission } from "./permissions.ts";
import type {
	AddPinnedCommentInput,
	AssignedPracticeItem,
	AssignPracticeItemInput,
	CollabThread,
	PinnedComment,
	ProposeTabEditInput,
	ResolveTabEditInput,
	ShareBandBundleInput,
	SharedBandBundle,
	TabEditProposal,
	TeacherSkillVerification,
	VerifySkillAsTeacherInput,
} from "./types.ts";

const SAFE_ITEM_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export class CollabValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "CollabValidationError";
	}
}

export function formatTimestampSec(seconds: number): string {
	const safe = Math.max(0, Math.floor(seconds));
	const mins = Math.floor(safe / 60);
	const secs = safe % 60;

	return `${String(mins)}:${String(secs).padStart(2, "0")}`;
}

export function createDefaultCollabThreads(now = "2026-04-12T10:00:00.000Z"): CollabThread[] {
	return [
		{
			mode: "async",
			itemId: "sem-perdao",
			itemKind: "composition",
			itemTitle: "Sem Perdão — Take 03 Review",
			takeLabel: "take-03-voz-violao.m4a",
			durationSec: 134,
			bpm: 84,
			key: "Em",
			members: [
				{ id: "member-owner", name: "You", role: "owner", instrumentLabel: "Author" },
				{ id: "member-teacher", name: "@Prof. Marcos", role: "teacher", instrumentLabel: "Guitar Mentor" },
				{ id: "member-bandmate", name: "@Ana Silva", role: "bandmate", instrumentLabel: "Band · Bass" },
				{ id: "member-viewer", name: "@Lucas", role: "viewer", instrumentLabel: "Listener · Charts" },
			],
			comments: [
				{
					id: "cmt-bar-14",
					itemId: "sem-perdao",
					itemKind: "composition",
					takeId: "take-03",
					barNumber: 14,
					timestampSec: 42,
					authorName: "@Prof. Marcos",
					authorRole: "teacher",
					text: "Relax your thumb on bar 14; fret the A on string 6 fret 5 so the bass rings cleanly into B7(b9).",
					replies: [],
					resolved: false,
					createdAt: now,
					authorship: { author: "human", source: "human-written" },
				},
				{
					id: "cmt-bar-19",
					itemId: "sem-perdao",
					itemKind: "composition",
					takeId: "take-03",
					barNumber: 19,
					timestampSec: 64,
					authorName: "@Ana Silva",
					authorRole: "bandmate",
					text: "Pocket feels steady on the bridge entry. I'll hold the low E root on beat 1 in our rehearsal chart.",
					replies: [],
					resolved: false,
					createdAt: now,
					authorship: { author: "human", source: "human-written" },
				},
			],
			tabEdits: [
				{
					id: "tab-edit-bar-14",
					itemId: "sem-perdao",
					itemKind: "composition",
					barNumber: 14,
					chordLabel: "Am7 → B7(b9)",
					originalAlphaTex: "- A bass: open string 5 (0) · p\n  i-m-a: fret 5-5-5",
					proposedAlphaTex: "+ A bass: string 6, fret 5 (5) · p\n  i-m-a: fret 5-5-5 (less stretch)",
					note: "Fret A on string 6 fret 5 to keep the bass ring clean into B7(b9).",
					proposedBy: "@Prof. Marcos",
					proposedByRole: "teacher",
					status: "pending",
					createdAt: now,
					authorship: { author: "human", source: "human-written" },
				},
			],
			assignments: [
				{
					id: "assign-clip-13-16",
					itemId: "sem-perdao",
					kind: "focus-clip",
					title: "Focus Clip: Bars 13–16 (Bridge entry)",
					detail: "Loop at 72 → 84 BPM with gap-click",
					startBar: 13,
					endBar: 16,
					targetBpm: 84,
					assignedBy: "@Prof. Marcos",
					assignedByRole: "teacher",
					status: "assigned",
					createdAt: now,
				},
				{
					id: "assign-drill-thumb-em",
					itemId: "sem-perdao",
					kind: "drill",
					title: "Drill: Thumb p relaxation in Em",
					detail: "5 clean reps before adding vocals",
					targetBpm: 84,
					assignedBy: "@Prof. Marcos",
					assignedByRole: "teacher",
					status: "assigned",
					createdAt: now,
				},
			],
			skillVerifications: [],
			bandBundles: [
				{
					id: "bundle-roda-chart",
					itemId: "sem-perdao",
					kind: "transposed-chart",
					title: "Garota de Ipanema — Roda Rehearsal Chart",
					targetKey: "F",
					bpm: 120,
					stemsSummary: "6 synced stems (nylon guitar muted for bass rehearsal)",
					notes: "Transposed to F for Thursday roda; count-in 2 bars.",
					sharedBy: "@Ana Silva",
					sharedByRole: "bandmate",
					createdAt: now,
				},
				{
					id: "bundle-mix-ab",
					itemId: "sem-perdao",
					kind: "mix-report",
					title: "Take 03 Bounce vs. Wave Reference (A/B)",
					mixReportId: "sem-perdao-take-03-mix",
					notes: "Measured -14.2 LUFS / -1.4 dBTP; check 280 Hz nylon guitar warmth.",
					sharedBy: "You",
					sharedByRole: "owner",
					createdAt: now,
				},
			],
			updatedAt: now,
		},
	];
}

export function validateCollabThread(thread: CollabThread): CollabThread {
	assertAsyncOnlyMode(thread.mode);

	if (!SAFE_ITEM_ID_RE.test(thread.itemId)) {
		throw new CollabValidationError(`Unsafe collab itemId: "${thread.itemId}"`);
	}

	if (thread.itemKind === "composition") {
		for (const comment of thread.comments) {
			assertCollabCompositionGuardrail(
				"composition",
				comment as unknown as Record<string, unknown>,
				`collab.comments.${comment.id}`,
			);
		}

		for (const proposal of thread.tabEdits) {
			assertCollabCompositionGuardrail(
				"composition",
				proposal as unknown as Record<string, unknown>,
				`collab.tabEdits.${proposal.id}`,
			);
		}
	}

	return thread;
}

export function addPinnedCommentToThread(thread: CollabThread, input: AddPinnedCommentInput): CollabThread {
	assertAsyncOnlyMode(thread.mode);
	assertCollabPermission(input.authorRole, "comment");

	const authorship = assertCollabCompositionGuardrail(
		thread.itemKind,
		input as unknown as Record<string, unknown>,
		"comment",
	);

	const text = input.text.trim();

	if (text.length === 0) {
		throw new CollabValidationError("Pinned comment text cannot be empty.");
	}

	if (input.barNumber === undefined && input.timestampSec === undefined) {
		throw new CollabValidationError("Pinned comment requires at least a barNumber or timestampSec.");
	}

	const now = input.now ?? new Date().toISOString();

	const nextComment: PinnedComment = {
		id: `cmt-${String(Date.now())}-${String(thread.comments.length + 1)}`,
		itemId: thread.itemId,
		itemKind: thread.itemKind,
		...(input.takeId !== undefined && input.takeId.trim().length > 0 ? { takeId: input.takeId.trim() } : {}),
		...(input.barNumber !== undefined ? { barNumber: input.barNumber } : {}),
		...(input.timestampSec !== undefined ? { timestampSec: input.timestampSec } : {}),
		authorName: input.authorName.trim(),
		authorRole: input.authorRole,
		text,
		replies: [],
		resolved: false,
		createdAt: now,
		...(authorship !== undefined ? { authorship } : {}),
	};

	return {
		...thread,
		comments: [...thread.comments, nextComment],
		updatedAt: now,
	};
}

export function proposeTabEditInThread(thread: CollabThread, input: ProposeTabEditInput): CollabThread {
	assertAsyncOnlyMode(thread.mode);
	assertCollabPermission(input.proposedByRole, "propose-tab-edit");

	const authorship = assertCollabCompositionGuardrail(
		thread.itemKind,
		input as unknown as Record<string, unknown>,
		"tabEdit",
	);

	if (input.proposedAlphaTex.trim().length === 0) {
		throw new CollabValidationError("Proposed fingering/tab edit cannot be empty.");
	}

	const now = input.now ?? new Date().toISOString();

	const proposal: TabEditProposal = {
		id: `tab-edit-${String(Date.now())}-${String(thread.tabEdits.length + 1)}`,
		itemId: thread.itemId,
		itemKind: thread.itemKind,
		barNumber: input.barNumber,
		...(input.chordLabel !== undefined && input.chordLabel.trim().length > 0
			? { chordLabel: input.chordLabel.trim() }
			: {}),
		originalAlphaTex: input.originalAlphaTex,
		proposedAlphaTex: input.proposedAlphaTex,
		note: input.note.trim(),
		proposedBy: input.proposedBy.trim(),
		proposedByRole: input.proposedByRole,
		status: "pending",
		createdAt: now,
		...(authorship !== undefined ? { authorship } : {}),
	};

	return {
		...thread,
		tabEdits: [...thread.tabEdits, proposal],
		updatedAt: now,
	};
}

export function resolveTabEditInThread(thread: CollabThread, input: ResolveTabEditInput): CollabThread {
	assertAsyncOnlyMode(thread.mode);
	assertCollabPermission(input.actorRole, "resolve-tab-edit");

	const target = thread.tabEdits.find((item) => item.id === input.proposalId);

	if (target === undefined) {
		throw new CollabValidationError(`Tab edit proposal "${input.proposalId}" not found.`);
	}

	const now = input.now ?? new Date().toISOString();

	return {
		...thread,
		tabEdits: thread.tabEdits.map((item) =>
			item.id === input.proposalId
				? {
						...item,
						status: input.decision,
						resolvedBy: input.actorName.trim(),
						resolvedAt: now,
					}
				: item,
		),
		updatedAt: now,
	};
}

export function assignPracticeItemInThread(thread: CollabThread, input: AssignPracticeItemInput): CollabThread {
	assertAsyncOnlyMode(thread.mode);
	assertCollabPermission(input.assignedByRole, "assign-practice");

	const title = input.title.trim();
	const detail = input.detail.trim();

	if (title.length === 0) {
		throw new CollabValidationError("Assigned practice item title cannot be empty.");
	}

	const now = input.now ?? new Date().toISOString();

	const assignment: AssignedPracticeItem = {
		id: `assign-${String(Date.now())}-${String(thread.assignments.length + 1)}`,
		itemId: thread.itemId,
		kind: input.kind,
		title,
		detail,
		...(input.startBar !== undefined ? { startBar: input.startBar } : {}),
		...(input.endBar !== undefined ? { endBar: input.endBar } : {}),
		...(input.targetBpm !== undefined ? { targetBpm: input.targetBpm } : {}),
		assignedBy: input.assignedBy.trim(),
		assignedByRole: input.assignedByRole,
		status: "assigned",
		createdAt: now,
	};

	return {
		...thread,
		assignments: [...thread.assignments, assignment],
		updatedAt: now,
	};
}

export function verifySkillAsTeacherInThread(
	thread: CollabThread,
	skills: readonly Skill[],
	input: VerifySkillAsTeacherInput,
): { readonly thread: CollabThread; readonly skills: Skill[]; readonly verification: TeacherSkillVerification } {
	assertAsyncOnlyMode(thread.mode);
	assertCollabPermission(input.verifiedByRole, "verify-skill");

	const now = input.now ?? new Date().toISOString();
	const summary = input.summary.trim();

	if (summary.length === 0) {
		throw new CollabValidationError("Teacher skill verification summary cannot be empty.");
	}

	const nextSkills = applySkillTransition(skills, {
		skillId: input.skillId,
		targetStatus: "held",
		evidence: {
			kind: "teacher-verification",
			summary,
			verifiedBy: input.verifiedBy.trim(),
			date: now,
		},
		now,
	});

	const verifiedSkill = nextSkills.find((s) => s.id === input.skillId);

	if (verifiedSkill === undefined) {
		throw new CollabValidationError(`Skill "${input.skillId}" not found.`);
	}

	const verification: TeacherSkillVerification = {
		id: `verify-${String(Date.now())}-${String(thread.skillVerifications.length + 1)}`,
		skillId: verifiedSkill.id,
		skillTitle: verifiedSkill.title,
		domain: verifiedSkill.domain,
		verifiedBy: input.verifiedBy.trim(),
		verifiedByRole: "teacher",
		summary,
		...(input.takeId !== undefined && input.takeId.trim().length > 0 ? { takeId: input.takeId.trim() } : {}),
		...(input.barRangeLabel !== undefined && input.barRangeLabel.trim().length > 0
			? { barRangeLabel: input.barRangeLabel.trim() }
			: {}),
		verifiedAt: now,
	};

	return {
		thread: {
			...thread,
			skillVerifications: [...thread.skillVerifications, verification],
			updatedAt: now,
		},
		skills: nextSkills,
		verification,
	};
}

export function shareBandBundleInThread(thread: CollabThread, input: ShareBandBundleInput): CollabThread {
	assertAsyncOnlyMode(thread.mode);
	assertCollabPermission(input.sharedByRole, "share-bundle");

	const title = input.title.trim();

	if (title.length === 0) {
		throw new CollabValidationError("Shared bundle title cannot be empty.");
	}

	const now = input.now ?? new Date().toISOString();

	const bundle: SharedBandBundle = {
		id: `bundle-${String(Date.now())}-${String(thread.bandBundles.length + 1)}`,
		itemId: thread.itemId,
		kind: input.kind,
		title,
		...(input.targetKey !== undefined && input.targetKey.trim().length > 0
			? { targetKey: input.targetKey.trim() }
			: {}),
		...(input.bpm !== undefined ? { bpm: input.bpm } : {}),
		...(input.stemsSummary !== undefined && input.stemsSummary.trim().length > 0
			? { stemsSummary: input.stemsSummary.trim() }
			: {}),
		...(input.mixReportId !== undefined && input.mixReportId.trim().length > 0
			? { mixReportId: input.mixReportId.trim() }
			: {}),
		...(input.notes !== undefined && input.notes.trim().length > 0 ? { notes: input.notes.trim() } : {}),
		sharedBy: input.sharedBy.trim(),
		sharedByRole: input.sharedByRole,
		createdAt: now,
	};

	return {
		...thread,
		bandBundles: [...thread.bandBundles, bundle],
		updatedAt: now,
	};
}

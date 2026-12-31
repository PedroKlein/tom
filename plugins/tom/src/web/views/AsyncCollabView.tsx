import { type JSX, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import {
	addPinnedCommentToThread,
	assignPracticeItemInThread,
	formatTimestampSec,
	proposeTabEditInThread,
	resolveTabEditInThread,
	shareBandBundleInThread,
	verifySkillAsTeacherInThread,
} from "../../collab/operations.ts";
import { canPerformCollabAction } from "../../collab/permissions.ts";
import {
	type AssignedPracticeKind,
	COLLAB_ROLES,
	type CollabRole,
	type CollabThread,
	type SharedBundleKind,
} from "../../collab/types.ts";
import type { Skill } from "../../domain/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";
import "./async-collab.css";

interface AsyncCollabViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

const ROLE_DISPLAY_NAME: Readonly<Record<CollabRole, string>> = {
	owner: "You",
	editor: "You (Editor)",
	teacher: "@Prof. Marcos",
	bandmate: "@Ana Silva",
	viewer: "@Lucas",
};

function roleMessageKey(role: CollabRole): string {
	switch (role) {
		case "owner":
			return "collabRoleOwner";
		case "editor":
			return "collabRoleEditor";
		case "teacher":
			return "collabRoleTeacher";
		case "bandmate":
			return "collabRoleBandmate";
		case "viewer":
			return "collabRoleViewer";
	}
}

function pinLeftPercent(
	comment: { readonly barNumber?: number; readonly timestampSec?: number },
	durationSec: number,
	idx: number,
): number {
	if (comment.timestampSec !== undefined && durationSec > 0) {
		return Math.min(88, Math.max(12, Math.round((comment.timestampSec / durationSec) * 100)));
	}

	if (comment.barNumber !== undefined) {
		return Math.min(88, Math.max(12, Math.round((comment.barNumber / 32) * 100)));
	}

	return Math.min(85, 22 + idx * 24);
}

export function AsyncCollabView({ snapshot, actions, translator }: AsyncCollabViewProps): JSX.Element {
	const { t } = translator;

	const initialThreads = useMemo<readonly CollabThread[]>(() => snapshot.collabThreads, [snapshot.collabThreads]);

	const [localThreads, setLocalThreads] = useState<readonly CollabThread[] | null>(null);
	const [localSkills, setLocalSkills] = useState<readonly Skill[] | null>(null);
	const [activeRole, setActiveRole] = useState<CollabRole>("owner");
	const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null);
	const [inviteNotice, setInviteNotice] = useState<boolean>(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	// Pinned comment form state
	const [commentBar, setCommentBar] = useState<string>("16");
	const [commentSec, setCommentSec] = useState<string>("52");
	const [commentText, setCommentText] = useState<string>("");

	// Propose fingering form state
	const [showProposeForm, setShowProposeForm] = useState<boolean>(false);
	const [proposalBar, setProposalBar] = useState<string>("19");
	const [proposalText, setProposalText] = useState<string>("");
	const [proposalNote, setProposalNote] = useState<string>("");

	// Skill verification form state
	const skills = localSkills ?? snapshot.skills;

	const defaultSkillId =
		skills.find((s) => s.id === "thumb-bass-independence")?.id ?? skills[0]?.id ?? "thumb-bass-independence";

	const [verifySkillId, setVerifySkillId] = useState<string>(defaultSkillId);

	const [verifySummary, setVerifySummary] = useState<string>("");

	// Assign Focus Clip / Drill form state
	const [showAssignForm, setShowAssignForm] = useState<boolean>(false);
	const [assignKind, setAssignKind] = useState<AssignedPracticeKind>("focus-clip");
	const [assignTitle, setAssignTitle] = useState<string>("");
	const [assignDetail, setAssignDetail] = useState<string>("");

	// Share Band Bundle form state
	const [showBundleForm, setShowBundleForm] = useState<boolean>(false);
	const [bundleKind, setBundleKind] = useState<SharedBundleKind>("transposed-chart");
	const [bundleTitle, setBundleTitle] = useState<string>("");
	const [bundleKey, setBundleKey] = useState<string>("F");
	const [bundleBpm, setBundleBpm] = useState<string>("116");

	const threads = localThreads ?? initialThreads;
	const thread = threads[0];

	if (thread === undefined) {
		return (
			<div className="tom-box" data-tom-view="collab" data-tom-collab-empty="true">
				<div className="tom-box-head">
					<span>{t("asyncReview")}</span>
				</div>
				<div
					className="tom-box-body"
					style={{ display: "flex", flexDirection: "column", gap: "10px", padding: "28px 24px" }}
				>
					<h2 className="tom-display" style={{ fontSize: "19px", margin: 0 }}>
						{t("collabEmptyTitle")}
					</h2>
					<p className="tom-muted" style={{ margin: 0, maxWidth: "520px", lineHeight: 1.55 }}>
						{t("collabEmptySubtitle")}
					</p>
				</div>
			</div>
		);
	}

	const durationSec = thread.durationSec ?? 134;
	const activeActorName = ROLE_DISPLAY_NAME[activeRole];
	const canComment = canPerformCollabAction(activeRole, "comment");
	const canProposeTab = canPerformCollabAction(activeRole, "propose-tab-edit");
	const canResolveTab = canPerformCollabAction(activeRole, "resolve-tab-edit");
	const canAssignPractice = canPerformCollabAction(activeRole, "assign-practice");
	const canVerifySkill = canPerformCollabAction(activeRole, "verify-skill");
	const canShareBundle = canPerformCollabAction(activeRole, "share-bundle");

	const updateThreadLocal = (nextThread: CollabThread): void => {
		setLocalThreads(threads.map((item) => (item.itemId === nextThread.itemId ? nextThread : item)));
	};

	const handleAddComment = async (): Promise<void> => {
		setErrorMessage(null);

		const barNum = commentBar.trim().length > 0 ? Number.parseInt(commentBar, 10) : undefined;
		const tsSec = commentSec.trim().length > 0 ? Number.parseInt(commentSec, 10) : undefined;

		const input = {
			itemId: thread.itemId,
			...(barNum !== undefined && !Number.isNaN(barNum) ? { barNumber: barNum } : {}),
			...(tsSec !== undefined && !Number.isNaN(tsSec) ? { timestampSec: tsSec } : {}),
			authorName: activeActorName,
			authorRole: activeRole,
			text: commentText,
		};

		try {
			const updated = addPinnedCommentToThread(thread, input);
			updateThreadLocal(updated);
			setCommentText("");

			if (actions.addPinnedComment !== undefined) {
				const nextSnapshot = await actions.addPinnedComment(input);
				setLocalThreads(nextSnapshot.collabThreads);
			}
		} catch (error) {
			setErrorMessage(error instanceof Error ? error.message : String(error));
		}
	};

	const handleProposeTabEdit = async (): Promise<void> => {
		setErrorMessage(null);

		const barNum = Math.max(1, Number.parseInt(proposalBar, 10) || 14);

		const input = {
			itemId: thread.itemId,
			barNumber: barNum,
			chordLabel: thread.key ?? "Em",
			originalAlphaTex: `- Bar ${String(barNum)}: current chart fingering`,
			proposedAlphaTex: proposalText,
			note: proposalNote.trim().length > 0 ? proposalNote : "Proposed alternative fingering",
			proposedBy: activeActorName,
			proposedByRole: activeRole,
		};

		try {
			const updated = proposeTabEditInThread(thread, input);
			updateThreadLocal(updated);
			setProposalText("");
			setProposalNote("");
			setShowProposeForm(false);

			if (actions.proposeTabEdit !== undefined) {
				const nextSnapshot = await actions.proposeTabEdit(input);
				setLocalThreads(nextSnapshot.collabThreads);
			}
		} catch (error) {
			setErrorMessage(error instanceof Error ? error.message : String(error));
		}
	};

	const handleResolveTabEdit = async (proposalId: string, decision: "accepted" | "kept-mine"): Promise<void> => {
		setErrorMessage(null);

		const input = {
			itemId: thread.itemId,
			proposalId,
			decision,
			actorName: activeActorName,
			actorRole: activeRole,
		};

		try {
			const updated = resolveTabEditInThread(thread, input);
			updateThreadLocal(updated);

			if (actions.resolveTabEdit !== undefined) {
				const nextSnapshot = await actions.resolveTabEdit(input);
				setLocalThreads(nextSnapshot.collabThreads);
			}
		} catch (error) {
			setErrorMessage(error instanceof Error ? error.message : String(error));
		}
	};

	const handleVerifySkill = async (): Promise<void> => {
		setErrorMessage(null);

		const input = {
			itemId: thread.itemId,
			skillId: verifySkillId,
			verifiedBy: activeActorName,
			verifiedByRole: activeRole,
			summary: verifySummary,
			takeId: thread.takeLabel,
		};

		try {
			const result = verifySkillAsTeacherInThread(thread, skills, input);
			updateThreadLocal(result.thread);
			setLocalSkills(result.skills);

			if (actions.verifySkillAsTeacher !== undefined) {
				const nextSnapshot = await actions.verifySkillAsTeacher(input);
				setLocalThreads(nextSnapshot.collabThreads);
				setLocalSkills(nextSnapshot.skills);
			}
		} catch (error) {
			setErrorMessage(error instanceof Error ? error.message : String(error));
		}
	};

	const handleAssignPractice = async (): Promise<void> => {
		setErrorMessage(null);

		const input = {
			itemId: thread.itemId,
			kind: assignKind,
			title: assignTitle,
			detail: assignDetail.trim().length > 0 ? assignDetail : "Practice slowly with gap-click",
			assignedBy: activeActorName,
			assignedByRole: activeRole,
		};

		try {
			const updated = assignPracticeItemInThread(thread, input);
			updateThreadLocal(updated);
			setAssignTitle("");
			setAssignDetail("");
			setShowAssignForm(false);

			if (actions.assignPracticeItem !== undefined) {
				const nextSnapshot = await actions.assignPracticeItem(input);
				setLocalThreads(nextSnapshot.collabThreads);
			}
		} catch (error) {
			setErrorMessage(error instanceof Error ? error.message : String(error));
		}
	};

	const handleShareBundle = async (): Promise<void> => {
		setErrorMessage(null);

		const parsedBpm = Number.parseInt(bundleBpm, 10);

		const input = {
			itemId: thread.itemId,
			kind: bundleKind,
			title: bundleTitle,
			...(bundleKind === "transposed-chart" ? { targetKey: bundleKey } : {}),
			...(bundleKind === "transposed-chart" && !Number.isNaN(parsedBpm) ? { bpm: parsedBpm } : {}),
			...(bundleKind === "transposed-chart"
				? { stemsSummary: "6 synced stems ready for async rehearsal" }
				: { mixReportId: snapshot.mixReports[0]?.id ?? "mix-report-ab" }),
			sharedBy: activeActorName,
			sharedByRole: activeRole,
		};

		try {
			const updated = shareBandBundleInThread(thread, input);
			updateThreadLocal(updated);
			setBundleTitle("");
			setShowBundleForm(false);

			if (actions.shareBandBundle !== undefined) {
				const nextSnapshot = await actions.shareBandBundle(input);
				setLocalThreads(nextSnapshot.collabThreads);
			}
		} catch (error) {
			setErrorMessage(error instanceof Error ? error.message : String(error));
		}
	};

	const latestVerification = thread.skillVerifications[thread.skillVerifications.length - 1];
	const selectedVerifySkill = skills.find((s) => s.id === verifySkillId);

	return (
		<div className="tom-ac-wrap" data-tom-view="collab" data-tom-collab-mode={thread.mode}>
			<header className="tom-ac-header" data-name="Async review top bar">
				<div className="tom-tools">
					<h2 className="tom-ac-title">{thread.itemTitle}</h2>
					<span className="tom-tag" data-tom-badge="async-only">
						{t("collabAsyncBadge")}
					</span>
					{thread.itemKind === "composition" ? (
						<span className="tom-status good" data-tom-badge="human-only">
							{t("humanAuthoredReadOnly")}
						</span>
					) : null}
				</div>

				<div className="tom-tools">
					<label className="tom-muted" style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
						<span>{t("collabRolePreviewLabel")}:</span>
						<select
							className="tom-ac-inline-select"
							aria-label={t("collabRolePreviewLabel")}
							data-tom-collab-role-select="true"
							value={activeRole}
							onChange={(event) => {
								setActiveRole(event.target.value as CollabRole);
								setErrorMessage(null);
							}}
						>
							{COLLAB_ROLES.map((role) => (
								<option key={role} value={role}>
									{t(roleMessageKey(role))} ({ROLE_DISPLAY_NAME[role]})
								</option>
							))}
						</select>
					</label>

					<button
						type="button"
						className="tom-btn small"
						onClick={() => {
							actions.navigate("compositions");
						}}
					>
						{t("compositionRoomTitle")}
					</button>

					<button
						type="button"
						className="tom-btn small"
						data-name="Invite mentor or band button"
						onClick={() => {
							setInviteNotice((prev) => !prev);
						}}
					>
						{t("reviewInviteMentor")}
					</button>
				</div>
			</header>

			{inviteNotice ? (
				<div className="tom-notice" data-tom-collab-invite-notice="true">
					<span>{t("reviewAsyncOnlyNotice")}</span>
				</div>
			) : null}

			{errorMessage !== null ? (
				<div className="tom-ac-error" role="alert" data-tom-collab-error="true">
					{errorMessage}
				</div>
			) : null}

			<div className="tom-ac-body">
				<div className="tom-ac-col">
					<section
						className="tom-box"
						data-name="Take waveform with bar-pinned comments"
						data-tom-panel="pinned-comments"
					>
						<div className="tom-box-head">
							<span>
								{thread.takeLabel ?? "take.m4a"}{" "}
								<span className="tom-tag" style={{ marginLeft: "6px" }}>
									recordingsDir
								</span>
							</span>
							<div className="tom-tools">
								<span className="tom-tag tom-mono">0:42 / {formatTimestampSec(durationSec)}</span>
								{thread.bpm !== undefined && thread.key !== undefined ? (
									<span className="tom-tag tom-mono">
										{String(thread.bpm)} BPM · {translator.keyLabel(thread.key)}
									</span>
								) : null}
							</div>
						</div>

						<div className="tom-ac-pad" style={{ borderBottom: "1px solid var(--tom-line)" }}>
							<div className="tom-ac-wave-wrap" data-tom-collab-waveform="true">
								{thread.comments.map((comment, idx) => {
									const left = pinLeftPercent(comment, durationSec, idx);

									const barText =
										comment.barNumber !== undefined ? t("reviewBarComment", comment.barNumber) : "";

									const tsText =
										comment.timestampSec !== undefined ? formatTimestampSec(comment.timestampSec) : "";

									const label = [barText, tsText].filter((part) => part.length > 0).join(" · ");

									return (
										<button
											key={comment.id}
											type="button"
											className={`tom-ac-pin ${idx % 2 === 1 ? "alt" : ""}`}
											style={{ left: `${String(left)}%` }}
											data-tom-comment-pin={comment.id}
											aria-pressed={selectedCommentId === comment.id}
											onClick={() => {
												setSelectedCommentId((prev) => (prev === comment.id ? null : comment.id));
											}}
										>
											{label}
										</button>
									);
								})}
								<div className="tom-ac-wave" />
							</div>
						</div>

						<div data-tom-comment-list="true">
							{thread.comments.map((comment) => {
								const barText = comment.barNumber !== undefined ? t("reviewBarComment", comment.barNumber) : "";

								const tsText =
									comment.timestampSec !== undefined ? formatTimestampSec(comment.timestampSec) : "";

								const badgeLabel = [barText, tsText].filter((part) => part.length > 0).join(" · ");

								return (
									<div
										key={comment.id}
										className={`tom-ac-cmt ${selectedCommentId === comment.id ? "selected" : ""}`}
										data-tom-comment-id={comment.id}
									>
										<div className="tom-ac-cmt-top">
											<span>
												<strong>{comment.authorName}</strong>{" "}
												<span className="tom-tag">{t(roleMessageKey(comment.authorRole))}</span>
											</span>
											{badgeLabel.length > 0 ? <span className="tom-tag tom-mono">{badgeLabel}</span> : null}
										</div>
										<div>&ldquo;{comment.text}&rdquo;</div>
									</div>
								);
							})}
						</div>

						<div className="tom-ac-form" data-tom-comment-form="true">
							{canComment ? (
								<>
									<div className="tom-ac-form-row">
										<label className="tom-muted">
											Bar{" "}
											<input
												type="number"
												min={1}
												max={2000}
												className="tom-ac-num-input"
												data-tom-comment-bar="true"
												value={commentBar}
												onChange={(event) => {
													setCommentBar(event.target.value);
												}}
											/>
										</label>
										<label className="tom-muted">
											Sec{" "}
											<input
												type="number"
												min={0}
												max={86400}
												className="tom-ac-num-input"
												data-tom-comment-sec="true"
												value={commentSec}
												onChange={(event) => {
													setCommentSec(event.target.value);
												}}
											/>
										</label>
									</div>
									<div className="tom-ac-form-row">
										<input
											type="text"
											className="tom-input"
											style={{ flex: 1 }}
											data-tom-comment-input="true"
											placeholder={t("reviewCommentPlaceholder")}
											value={commentText}
											onChange={(event) => {
												setCommentText(event.target.value);
											}}
										/>
										<button
											type="button"
											className="tom-btn main small"
											data-tom-comment-submit="true"
											onClick={() => {
												void handleAddComment();
											}}
										>
											{t("reviewPinComment")}
										</button>
									</div>
								</>
							) : (
								<span className="tom-muted" data-tom-viewer-readonly="true">
									{t("reviewViewerReadOnlyHint")}
								</span>
							)}
						</div>
					</section>

					<section
						className="tom-box"
						data-name="Proposed fingering and tab edit diff"
						data-tom-panel="tab-edit-diff"
					>
						<div className="tom-box-head">
							<span>{t("reviewProposedTabHeading", thread.tabEdits[0]?.barNumber ?? 14)}</span>
							<div className="tom-tools">
								<span className="tom-tag">{t("reviewHumanAcceptedTag")}</span>
								{canProposeTab ? (
									<button
										type="button"
										className="tom-btn quiet small"
										data-tom-tab-propose-toggle="true"
										onClick={() => {
											setShowProposeForm((prev) => !prev);
										}}
									>
										{t("reviewProposeFingering")}
									</button>
								) : null}
							</div>
						</div>

						{thread.tabEdits.map((proposal) => (
							<div
								key={proposal.id}
								className="tom-ac-pad"
								style={{ borderBottom: "1px solid var(--tom-line)" }}
								data-tom-tab-proposal={proposal.id}
								data-tom-tab-status={proposal.status}
							>
								<div className="tom-ac-diff">
									<div className="tom-ac-diff-box">
										<span className="tom-muted" style={{ fontFamily: "var(--tom-font)" }}>
											{t("reviewCurrentChartLabel", proposal.barNumber)}
										</span>
										{proposal.chordLabel !== undefined ? <span>{proposal.chordLabel}</span> : null}
										<pre className="tom-ac-diff-pre" style={{ color: "var(--tom-bad-text)" }}>
											{proposal.originalAlphaTex}
										</pre>
									</div>
									<div className="tom-ac-diff-box prop">
										<span
											style={{
												color: "var(--tom-good-text)",
												fontFamily: "var(--tom-font)",
												fontWeight: 600,
												fontSize: "12px",
											}}
										>
											{t("reviewProposedByLabel", proposal.proposedBy)}
										</span>
										{proposal.chordLabel !== undefined ? <span>{proposal.chordLabel}</span> : null}
										<pre className="tom-ac-diff-pre" style={{ color: "var(--tom-good-text)" }}>
											{proposal.proposedAlphaTex}
										</pre>
									</div>
								</div>

								<div
									style={{
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										gap: "8px",
										flexWrap: "wrap",
									}}
								>
									<div>
										{proposal.status === "accepted" ? (
											<span className="tom-status good" data-tom-tab-status-badge={proposal.id}>
												{t("reviewStatusAccepted")}
											</span>
										) : null}
										{proposal.status === "kept-mine" ? (
											<span className="tom-tag" data-tom-tab-status-badge={proposal.id}>
												{t("reviewStatusKeptMine")}
											</span>
										) : null}
										{proposal.status === "pending" && !canResolveTab ? (
											<span className="tom-muted">{t("reviewOwnerOnlyResolveHint")}</span>
										) : null}
									</div>

									{proposal.status === "pending" ? (
										<div className="tom-tools">
											<button
												type="button"
												className="tom-btn quiet small"
												disabled={!canResolveTab}
												data-tom-tab-keep={proposal.id}
												onClick={() => {
													void handleResolveTabEdit(proposal.id, "kept-mine");
												}}
											>
												{t("reviewKeepMine")}
											</button>
											<button
												type="button"
												className="tom-btn main small"
												disabled={!canResolveTab}
												data-tom-tab-accept={proposal.id}
												onClick={() => {
													void handleResolveTabEdit(proposal.id, "accepted");
												}}
											>
												{t("reviewAcceptFingering")}
											</button>
										</div>
									) : null}
								</div>
							</div>
						))}

						{showProposeForm && canProposeTab ? (
							<div className="tom-ac-form" data-tom-tab-propose-form="true">
								<div className="tom-ac-form-row">
									<label className="tom-muted">
										Bar{" "}
										<input
											type="number"
											min={1}
											max={2000}
											className="tom-ac-num-input"
											value={proposalBar}
											onChange={(event) => {
												setProposalBar(event.target.value);
											}}
										/>
									</label>
									<input
										type="text"
										className="tom-input"
										style={{ flex: 1 }}
										placeholder="+ Proposed alphaTex / fingering line…"
										value={proposalText}
										onChange={(event) => {
											setProposalText(event.target.value);
										}}
									/>
								</div>
								<div className="tom-ac-form-row">
									<input
										type="text"
										className="tom-input"
										style={{ flex: 1 }}
										placeholder="Why this fingering helps…"
										value={proposalNote}
										onChange={(event) => {
											setProposalNote(event.target.value);
										}}
									/>
									<button
										type="button"
										className="tom-btn main small"
										onClick={() => {
											void handleProposeTabEdit();
										}}
									>
										{t("reviewProposeFingering")}
									</button>
								</div>
							</div>
						) : null}
					</section>
				</div>

				<div className="tom-ac-col">
					<section
						className="tom-box"
						data-name="Teacher Skill Verification card"
						data-tom-panel="skill-verification"
					>
						<div className="tom-box-head">
							<span>{t("reviewSkillVerificationTitle")}</span>
							<span
								className={latestVerification !== undefined ? "tom-status good" : "tom-tag"}
								data-tom-verify-badge="true"
							>
								{latestVerification !== undefined
									? t("reviewVerifiedHeldBadge")
									: t("reviewReadyToVerifyBadge")}
							</span>
						</div>

						<div className="tom-ac-pad">
							{latestVerification !== undefined ? (
								<div data-tom-latest-verification="true">
									<div
										style={{
											display: "flex",
											justifyContent: "space-between",
											alignItems: "center",
											gap: "8px",
											marginBottom: "6px",
										}}
									>
										<strong>{latestVerification.skillTitle}</strong>
										<span className="tom-tag">{latestVerification.domain} · Skills Map</span>
									</div>
									<div className="tom-muted" style={{ lineHeight: 1.45 }}>
										Verified by <strong>{latestVerification.verifiedBy}</strong>: {latestVerification.summary}{" "}
										Evidence recorded in{" "}
										<span className="tom-mono">{snapshot.config.storage.libraryDir}/skills/</span>.
									</div>
								</div>
							) : (
								<div className="tom-muted">
									{selectedVerifySkill !== undefined ? (
										<span>
											Target skill: <strong>{selectedVerifySkill.title}</strong> (
											{selectedVerifySkill.status})
										</span>
									) : null}
								</div>
							)}

							{canVerifySkill ? (
								<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
									<select
										className="tom-select"
										aria-label={t("reviewSkillVerificationTitle")}
										data-tom-verify-skill-select="true"
										value={verifySkillId}
										onChange={(event) => {
											setVerifySkillId(event.target.value);
										}}
									>
										{skills.map((skill) => (
											<option key={skill.id} value={skill.id}>
												{skill.title} ({skill.status})
											</option>
										))}
									</select>
									<input
										type="text"
										className="tom-input"
										data-tom-verify-summary-input="true"
										placeholder={t("reviewVerifySkillPlaceholder")}
										value={verifySummary}
										onChange={(event) => {
											setVerifySummary(event.target.value);
										}}
									/>
									<div className="tom-tools">
										<button
											type="button"
											className="tom-btn main small"
											data-tom-verify-skill-btn="true"
											onClick={() => {
												void handleVerifySkill();
											}}
										>
											{t("reviewVerifySkill")}
										</button>
										<button
											type="button"
											className="tom-btn quiet small"
											onClick={() => {
												actions.navigate("skills");
											}}
										>
											{t("reviewViewOnSkillsMap")}
										</button>
									</div>
								</div>
							) : (
								<div className="tom-tools" style={{ justifyContent: "space-between" }}>
									<span className="tom-muted">{t("reviewTeacherOnlyVerifyHint")}</span>
									<button
										type="button"
										className="tom-btn quiet small"
										onClick={() => {
											actions.navigate("skills");
										}}
									>
										{t("reviewViewOnSkillsMap")}
									</button>
								</div>
							)}
						</div>
					</section>

					<section
						className="tom-box"
						data-name="Assigned Focus Clip and Drill"
						data-tom-panel="assigned-practice"
					>
						<div className="tom-box-head">
							<span>{t("reviewAssignedPracticeTitle")}</span>
							<div className="tom-tools">
								<span className="tom-tag">{t("reviewFromAuthor", "@Prof. Marcos")}</span>
								{canAssignPractice ? (
									<button
										type="button"
										className="tom-btn quiet small"
										data-tom-assign-toggle="true"
										onClick={() => {
											setShowAssignForm((prev) => !prev);
										}}
									>
										{t("reviewAssignNew")}
									</button>
								) : null}
							</div>
						</div>

						{thread.assignments.map((item) => (
							<div key={item.id} className="tom-ac-row" data-tom-assignment-id={item.id}>
								<div>
									<strong>{item.title}</strong>
									<div className="tom-muted">{item.detail}</div>
								</div>
								{item.kind === "focus-clip" ? (
									<button
										type="button"
										className="tom-btn small"
										onClick={() => {
											if (actions.openStage !== undefined) {
												actions.openStage("guitar", snapshot.songs[0]?.id ?? null);
											} else {
												actions.navigate("stage");
											}
										}}
									>
										{t("reviewOpenClip")}
									</button>
								) : (
									<button
										type="button"
										className="tom-btn small"
										onClick={() => {
											actions.navigate("drills");
										}}
									>
										{t("reviewAddToPlan")}
									</button>
								)}
							</div>
						))}

						{showAssignForm && canAssignPractice ? (
							<div className="tom-ac-form" data-tom-assign-form="true">
								<div className="tom-ac-form-row">
									<select
										className="tom-ac-inline-select"
										value={assignKind}
										onChange={(event) => {
											setAssignKind(event.target.value as AssignedPracticeKind);
										}}
									>
										<option value="focus-clip">Focus Clip</option>
										<option value="drill">Drill</option>
									</select>
									<input
										type="text"
										className="tom-input"
										style={{ flex: 1 }}
										placeholder={t("reviewAssignTitlePlaceholder")}
										value={assignTitle}
										onChange={(event) => {
											setAssignTitle(event.target.value);
										}}
									/>
								</div>
								<div className="tom-ac-form-row">
									<input
										type="text"
										className="tom-input"
										style={{ flex: 1 }}
										placeholder={t("reviewAssignDetailPlaceholder")}
										value={assignDetail}
										onChange={(event) => {
											setAssignDetail(event.target.value);
										}}
									/>
									<button
										type="button"
										className="tom-btn main small"
										onClick={() => {
											void handleAssignPractice();
										}}
									>
										{t("add")}
									</button>
								</div>
							</div>
						) : null}
					</section>

					<section className="tom-box" data-name="Shared Band and Roda bundles" data-tom-panel="band-bundles">
						<div className="tom-box-head">
							<span>{t("reviewBandBundlesTitle")}</span>
							<div className="tom-tools">
								<span className="tom-tag tom-mono">{String(thread.bandBundles.length)}</span>
								{canShareBundle ? (
									<button
										type="button"
										className="tom-btn quiet small"
										data-tom-bundle-toggle="true"
										onClick={() => {
											setShowBundleForm((prev) => !prev);
										}}
									>
										{t("reviewShareBundle")}
									</button>
								) : null}
							</div>
						</div>

						{thread.bandBundles.map((bundle) => (
							<div key={bundle.id} className="tom-ac-row" data-tom-bundle-id={bundle.id}>
								<div>
									<strong>{bundle.title}</strong>
									<div className="tom-muted">
										{bundle.kind === "transposed-chart" ? (
											<span>
												{bundle.targetKey !== undefined
													? `Key ${translator.keyLabel(bundle.targetKey)}`
													: ""}
												{bundle.bpm !== undefined ? ` · ${String(bundle.bpm)} BPM` : ""}
												{bundle.stemsSummary !== undefined ? ` · ${bundle.stemsSummary}` : ""}
											</span>
										) : (
											<span>Mix A/B{bundle.notes !== undefined ? ` · ${bundle.notes}` : ""}</span>
										)}
									</div>
								</div>
								<span className="tom-tag">
									{bundle.kind === "transposed-chart" ? "Chart + Stems" : "Mix A/B"}
								</span>
							</div>
						))}

						{showBundleForm && canShareBundle ? (
							<div className="tom-ac-form" data-tom-bundle-form="true">
								<div className="tom-ac-form-row">
									<select
										className="tom-ac-inline-select"
										value={bundleKind}
										onChange={(event) => {
											setBundleKind(event.target.value as SharedBundleKind);
										}}
									>
										<option value="transposed-chart">Transposed Chart</option>
										<option value="mix-report">Mix Report A/B</option>
									</select>
									<input
										type="text"
										className="tom-input"
										style={{ flex: 1 }}
										placeholder={t("reviewBundleTitlePlaceholder")}
										value={bundleTitle}
										onChange={(event) => {
											setBundleTitle(event.target.value);
										}}
									/>
								</div>
								{bundleKind === "transposed-chart" ? (
									<div className="tom-ac-form-row">
										<input
											type="text"
											className="tom-ac-num-input"
											placeholder="Key"
											value={bundleKey}
											onChange={(event) => {
												setBundleKey(event.target.value);
											}}
										/>
										<input
											type="number"
											className="tom-ac-num-input"
											placeholder="BPM"
											value={bundleBpm}
											onChange={(event) => {
												setBundleBpm(event.target.value);
											}}
										/>
										<button
											type="button"
											className="tom-btn main small"
											onClick={() => {
												void handleShareBundle();
											}}
										>
											{t("reviewShareBundle")}
										</button>
									</div>
								) : (
									<div className="tom-ac-form-row" style={{ justifyContent: "flex-end" }}>
										<button
											type="button"
											className="tom-btn main small"
											onClick={() => {
												void handleShareBundle();
											}}
										>
											{t("reviewShareBundle")}
										</button>
									</div>
								)}
							</div>
						) : null}
					</section>

					<section
						className="tom-box"
						data-name="Workspace collaborators and guardrail"
						data-tom-panel="workspace-roles"
					>
						<div className="tom-box-head">
							<span>{t("reviewSharedAccessTitle")}</span>
							<span className="tom-tag">
								{thread.itemKind === "composition" ? t("compositionRoomTitle") : t("repertoire")}
							</span>
						</div>

						{thread.members.map((member) => (
							<div key={member.id} className="tom-ac-row" data-tom-member-role={member.role}>
								<span>
									<strong>{member.name}</strong>{" "}
									{member.instrumentLabel !== undefined ? (
										<span className="tom-muted">({member.instrumentLabel})</span>
									) : null}
								</span>
								<span className="tom-tag">{t(roleMessageKey(member.role))}</span>
							</div>
						))}
					</section>
				</div>
			</div>
		</div>
	);
}

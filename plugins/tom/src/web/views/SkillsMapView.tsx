import { type JSX, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { Skill, SkillDomain, SkillStatus } from "../../domain/index.ts";
import {
	applySkillTransition,
	computeMinimalDependencyTree,
	layoutSkillsGraph,
	recomputeSkillStatuses,
	SkillTransitionError,
} from "../../learnharness/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";
import "./learnharness.css";

interface SkillsMapViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

const DOMAIN_ORDER: readonly ("all" | SkillDomain)[] = [
	"all",
	"theory",
	"reading",
	"guitar",
	"rhythm",
	"piano",
	"vocal",
	"ear",
	"mixing",
];

function domainLabelKey(domain: "all" | SkillDomain): string {
	switch (domain) {
		case "all":
			return "skillsAllDomains";
		case "theory":
			return "skillsDomainTheory";
		case "reading":
			return "skillsDomainReading";
		case "guitar":
			return "skillsDomainGuitar";
		case "rhythm":
			return "skillsDomainRhythm";
		case "piano":
			return "skillsDomainPiano";
		case "vocal":
			return "skillsDomainVocal";
		case "ear":
			return "skillsDomainEar";
		case "mixing":
			return "skillsDomainMixing";
		case "improvisation":
			return "skillsDomainImprovisation";
	}
}

function statusBadgeClass(status: SkillStatus): string {
	switch (status) {
		case "held":
			return "tom-status good";
		case "checking":
			return "tom-status main";
		case "ready":
			return "tom-tag";
		case "locked":
			return "tom-tag";
	}
}

function statusLabelKey(status: SkillStatus): string {
	switch (status) {
		case "held":
			return "skillStatusHeld";
		case "checking":
			return "skillStatusChecking";
		case "ready":
			return "skillStatusReady";
		case "locked":
			return "skillStatusLocked";
	}
}

function nodeColors(
	status: SkillStatus,
	selected: boolean,
): {
	readonly fill: string;
	readonly stroke: string;
	readonly strokeWidth: number;
	readonly dash?: string;
	readonly subFill: string;
} {
	if (selected) {
		return {
			fill: "var(--tom-main-soft)",
			stroke: "var(--tom-main)",
			strokeWidth: 2.4,
			subFill: "var(--tom-main-strong)",
		};
	}

	switch (status) {
		case "held":
			return {
				fill: "var(--tom-good-soft)",
				stroke: "var(--tom-good)",
				strokeWidth: 1.5,
				subFill: "var(--tom-good-text)",
			};
		case "checking":
			return {
				fill: "var(--tom-warn-soft)",
				stroke: "var(--tom-warn)",
				strokeWidth: 1.8,
				subFill: "var(--tom-warn-text)",
			};
		case "ready":
			return {
				fill: "var(--tom-surface)",
				stroke: "var(--tom-line-2)",
				strokeWidth: 1.5,
				subFill: "var(--tom-ink-2)",
			};
		case "locked":
			return {
				fill: "var(--tom-sunken)",
				stroke: "var(--tom-line-2)",
				strokeWidth: 1.2,
				dash: "4 3",
				subFill: "var(--tom-ink-3)",
			};
	}
}

export function SkillsMapView({ snapshot, actions, translator }: SkillsMapViewProps): JSX.Element {
	const { t } = translator;
	const [domainFilter, setDomainFilter] = useState<"all" | SkillDomain>("all");
	const [localSkills, setLocalSkills] = useState<readonly Skill[] | null>(null);
	const [selectedId, setSelectedId] = useState<string>("secondary-dominants");
	const [evidenceSummary, setEvidenceSummary] = useState<string>("");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const allSkills = useMemo(
		() => recomputeSkillStatuses(localSkills ?? snapshot.skills),
		[localSkills, snapshot.skills],
	);

	const visibleSkills = useMemo(
		() => (domainFilter === "all" ? allSkills : allSkills.filter((skill) => skill.domain === domainFilter)),
		[allSkills, domainFilter],
	);

	const selectedSkill =
		visibleSkills.find((skill) => skill.id === selectedId) ??
		allSkills.find((skill) => skill.id === selectedId) ??
		visibleSkills[0] ??
		allSkills[0];

	const graphLayout = useMemo(
		() => layoutSkillsGraph(visibleSkills, selectedSkill?.id ?? null),
		[visibleSkills, selectedSkill?.id],
	);

	const minimalTree = useMemo(
		() => (selectedSkill !== undefined ? computeMinimalDependencyTree(allSkills, selectedSkill.id) : null),
		[allSkills, selectedSkill],
	);

	const domainCounts = useMemo(() => {
		const counts = new Map<string, number>();
		counts.set("all", allSkills.length);

		for (const skill of allSkills) {
			counts.set(skill.domain, (counts.get(skill.domain) ?? 0) + 1);
		}

		return counts;
	}, [allSkills]);

	const handleMarkHeldWithEvidence = async (): Promise<void> => {
		if (selectedSkill === undefined) {
			return;
		}

		setErrorMsg(null);
		const summary = evidenceSummary.trim();

		try {
			const updated = applySkillTransition(allSkills, {
				skillId: selectedSkill.id,
				targetStatus: "held",
				...(summary.length > 0
					? {
							evidence: {
								kind: "check",
								summary,
							},
						}
					: {}),
			});

			setLocalSkills(updated);
			setEvidenceSummary("");

			if (actions.updateSkillStatus !== undefined) {
				await actions.updateSkillStatus({
					skillId: selectedSkill.id,
					targetStatus: "held",
					...(summary.length > 0
						? {
								evidence: {
									kind: "check",
									summary,
								},
							}
						: {}),
				});
			}
		} catch (error) {
			setErrorMsg(error instanceof SkillTransitionError ? error.message : String(error));
		}
	};

	const linkedSongs = snapshot.songs.slice(0, 3);
	const linkedComposition = snapshot.compositions[0];

	if (allSkills.length === 0) {
		return (
			<div className="tom-box" data-tom-view="skills" data-tom-skills-empty="true">
				<div className="tom-box-head">
					<span>{t("skillsMapTitle")}</span>
				</div>
				<div
					className="tom-box-body"
					style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "28px 24px" }}
				>
					<h2 className="tom-display" style={{ fontSize: "19px", margin: 0 }}>
						{t("skillsEmptyTitle")}
					</h2>
					<p className="tom-muted" style={{ margin: 0, maxWidth: "520px", lineHeight: 1.55 }}>
						{t("skillsEmptySubtitle")}
					</p>
					<div className="tom-tools">
						<button
							type="button"
							className="tom-btn main small"
							data-tom-skills-run-probe="true"
							onClick={() => {
								actions.navigate("probe");
							}}
						>
							{t("skillsRunLevelProbe")}
						</button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="tom-sm-layout" data-tom-view="skills">
			<aside className="tom-sm-side" data-name="Skills domain filter">
				<div
					style={{
						fontSize: "11px",
						fontWeight: 700,
						color: "var(--tom-ink-3)",
						padding: "4px 8px",
						letterSpacing: "0.05em",
						textTransform: "uppercase",
					}}
				>
					{t("skillsDomainsHeader")}
				</div>
				{DOMAIN_ORDER.map((domain) => {
					const count = domainCounts.get(domain) ?? 0;

					if (domain !== "all" && count === 0) {
						return null;
					}

					return (
						<button
							key={domain}
							type="button"
							className={domainFilter === domain ? "tom-sm-item on" : "tom-sm-item"}
							data-tom-skills-domain={domain}
							onClick={() => {
								setDomainFilter(domain);
							}}
						>
							<span>{t(domainLabelKey(domain))}</span>
							<span className="tom-tag">{String(count)}</span>
						</button>
					);
				})}
			</aside>

			<section className="tom-sm-main" data-name="Skills dependency graph panel">
				<header className="tom-sm-top">
					<div style={{ display: "flex", alignItems: "baseline", gap: "10px", flexWrap: "wrap" }}>
						<h1 className="tom-display" style={{ fontSize: "17px", margin: 0 }}>
							{t("skillsMapTitle")}
						</h1>
						<span className="tom-muted">{t("skillsMapSubtitle")}</span>
					</div>
					<div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
						<span className="tom-status good">{t("skillStatusHeld")}</span>
						<span className="tom-status main">{t("skillStatusChecking")}</span>
						<span className="tom-tag">{t("skillStatusReady")}</span>
					</div>
				</header>

				<div className="tom-sm-canvas" data-name="Dependency graph SVG">
					<svg
						viewBox={`0 0 ${String(graphLayout.width)} ${String(graphLayout.height)}`}
						width="100%"
						style={{
							minWidth: `${String(Math.min(720, graphLayout.width))}px`,
							height: "auto",
							display: "block",
						}}
						role="img"
						aria-label={t("skillsMapTitle")}
					>
						<g fill="none">
							{graphLayout.edges.map((edge) => (
								<path
									key={`${edge.fromId}->${edge.toId}`}
									d={edge.path}
									stroke={edge.highlighted ? "var(--tom-main)" : "var(--tom-line-3)"}
									strokeWidth={edge.highlighted ? 2.2 : 1.5}
								/>
							))}
						</g>

						{graphLayout.nodes.map((node) => {
							const isSelected = selectedSkill?.id === node.skill.id;
							const colors = nodeColors(node.skill.status, isSelected);

							const titleText =
								node.skill.title.length > 22 ? `${node.skill.title.slice(0, 21)}…` : node.skill.title;

							return (
								<foreignObject
									key={node.skill.id}
									x={node.x}
									y={node.y}
									width={node.width}
									height={node.height}
								>
									<button
										type="button"
										className="tom-sm-node"
										data-tom-skill-node={node.skill.id}
										data-tom-skill-status={node.skill.status}
										aria-pressed={isSelected}
										style={{
											width: "100%",
											height: "100%",
											borderRadius: "10px",
											border: `${String(colors.strokeWidth)}px ${colors.dash !== undefined ? "dashed" : "solid"} ${colors.stroke}`,
											background: colors.fill,
											padding: "10px 12px",
											textAlign: "left",
											display: "flex",
											flexDirection: "column",
											justifyContent: "center",
											gap: "4px",
											fontFamily: "var(--tom-font)",
											color: "var(--tom-ink)",
										}}
										onClick={() => {
											setSelectedId(node.skill.id);
											setErrorMsg(null);
										}}
									>
										<span
											style={{
												fontSize: "13px",
												fontWeight: isSelected ? 700 : 600,
												whiteSpace: "nowrap",
												overflow: "hidden",
												textOverflow: "ellipsis",
											}}
										>
											{titleText}
										</span>
										<span style={{ fontSize: "11.5px", color: colors.subFill }}>
											{`● ${t(statusLabelKey(node.skill.status))} · ${node.skill.domain}`}
										</span>
									</button>
								</foreignObject>
							);
						})}
					</svg>
				</div>
			</section>

			<aside className="tom-sm-insp" data-name="Selected skill inspector" data-tom-skill-inspector="true">
				{selectedSkill !== undefined ? (
					<>
						<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
							<div
								style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}
							>
								<span className="tom-tag">{selectedSkill.domain}</span>
								<span className={statusBadgeClass(selectedSkill.status)} data-tom-inspector-status="true">
									{t(statusLabelKey(selectedSkill.status))}
								</span>
							</div>

							<h2 className="tom-display" style={{ fontSize: "19px", margin: "2px 0 0" }}>
								{selectedSkill.title}
							</h2>

							{selectedSkill.terms["pt-BR"] !== undefined || selectedSkill.terms["en"] !== undefined ? (
								<div className="tom-muted" data-tom-skill-bilingual="true">
									PT-BR: {selectedSkill.terms["pt-BR"] ?? selectedSkill.title} · EN:{" "}
									{selectedSkill.terms["en"] ?? selectedSkill.title}
								</div>
							) : null}

							{selectedSkill.notes !== undefined ? (
								<p className="tom-muted" style={{ margin: 0, lineHeight: 1.5 }}>
									{selectedSkill.notes}
								</p>
							) : null}
						</div>

						{minimalTree !== null ? (
							<div className="tom-sm-sec">
								<strong>{t("skillPrerequisites")}</strong>
								<span className="tom-muted">
									{t("skillMinimalTreeHint", minimalTree.missingSteps.length, minimalTree.skippedHeld.length)}
								</span>
								{minimalTree.allAncestors.length === 0 ? (
									<span className="tom-muted">Root foundation skill — ready immediately.</span>
								) : (
									minimalTree.allAncestors.map((prereq) => (
										<div key={prereq.id} className="tom-sm-row">
											<span>{prereq.title}</span>
											<span className={statusBadgeClass(prereq.status)}>
												{t(statusLabelKey(prereq.status))}
											</span>
										</div>
									))
								)}
							</div>
						) : null}

						<div className="tom-sm-sec">
							<strong>{t("skillEvidence")}</strong>
							{selectedSkill.evidence.length === 0 ? (
								<span className="tom-muted">{t("skillNoEvidenceYet")}</span>
							) : (
								selectedSkill.evidence.map((ev) => (
									<div key={ev.id} className="tom-sm-row" style={{ alignItems: "flex-start" }}>
										<span>{ev.summary}</span>
										<span className="tom-tag">{ev.kind}</span>
									</div>
								))
							)}

							{selectedSkill.status !== "held" ? (
								<div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "4px" }}>
									<input
										type="text"
										className="tom-input"
										data-tom-skill-evidence-input="true"
										value={evidenceSummary}
										placeholder={t("skillEvidencePlaceholder")}
										onChange={(event) => {
											setEvidenceSummary(event.target.value);
											setErrorMsg(null);
										}}
									/>
									{errorMsg !== null ? (
										<span role="alert" style={{ color: "var(--tom-bad-text)", fontSize: "12px" }}>
											{errorMsg}
										</span>
									) : null}
									<button
										type="button"
										className="tom-btn small"
										data-tom-skill-mark-held="true"
										onClick={() => {
											void handleMarkHeldWithEvidence();
										}}
									>
										{t("skillRecordCheckEvidence")}
									</button>
								</div>
							) : null}
						</div>

						<div className="tom-sm-sec">
							<strong>{t("skillAppearsInMusic")}</strong>
							{linkedSongs.length === 0 && linkedComposition === undefined ? (
								<span className="tom-muted">{t("skillNoLinkedMusic")}</span>
							) : (
								<>
									{linkedSongs.map((song) => (
										<div key={song.id} className="tom-sm-row">
											<span>
												{song.title} ({translator.keyLabel(song.key)})
											</span>
											<button
												type="button"
												className="tom-btn quiet small"
												onClick={() => {
													if (actions.openStage !== undefined) {
														actions.openStage("guitar", song.id);
													} else {
														actions.navigate("stage");
													}
												}}
											>
												{t("openStage")}
											</button>
										</div>
									))}
									{linkedComposition !== undefined ? (
										<div className="tom-sm-row">
											<span>{linkedComposition.title}</span>
											<button
												type="button"
												className="tom-btn quiet small"
												onClick={() => {
													actions.navigate("compositions");
												}}
											>
												{t("compositions")}
											</button>
										</div>
									) : null}
								</>
							)}
						</div>

						<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
							<button
								type="button"
								className="tom-btn main"
								style={{ width: "100%", justifyContent: "center" }}
								data-tom-skill-launch-study="true"
								onClick={() => {
									actions.navigate("probe");
								}}
							>
								{t("skillLaunchStudy")}
							</button>
							<button
								type="button"
								className="tom-btn"
								style={{ width: "100%", justifyContent: "center" }}
								onClick={() => {
									actions.navigate("probe");
								}}
							>
								{t("skillRunQuickProbe")}
							</button>
						</div>
					</>
				) : null}
			</aside>
		</div>
	);
}

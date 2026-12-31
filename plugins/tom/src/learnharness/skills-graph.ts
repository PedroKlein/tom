import {
	parseSkill,
	type Skill,
	type SkillEvidence,
	type SkillEvidenceKind,
	type SkillStatus,
} from "../domain/index.ts";

export class SkillTransitionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SkillTransitionError";
	}
}

export interface SkillTransitionInput {
	readonly skillId: string;
	readonly targetStatus: SkillStatus;
	readonly evidence?: {
		readonly kind: SkillEvidenceKind;
		readonly summary: string;
		readonly verifiedBy?: string;
		readonly date?: string;
	};
	readonly now?: string;
}

export interface MinimalDependencyTree {
	readonly target: Skill;
	readonly allAncestors: readonly Skill[];
	readonly missingSteps: readonly Skill[];
	readonly skippedHeld: readonly Skill[];
}

export interface SkillGraphNodeLayout {
	readonly skill: Skill;
	readonly column: number;
	readonly row: number;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface SkillGraphEdgeLayout {
	readonly fromId: string;
	readonly toId: string;
	readonly path: string;
	readonly highlighted: boolean;
}

export interface SkillGraphLayout {
	readonly nodes: readonly SkillGraphNodeLayout[];
	readonly edges: readonly SkillGraphEdgeLayout[];
	readonly width: number;
	readonly height: number;
}

export function recomputeSkillStatuses(skills: readonly Skill[]): Skill[] {
	const byId = new Map<string, Skill>(skills.map((skill) => [skill.id, skill]));

	const effectiveHeld = new Set<string>();

	for (const skill of skills) {
		if (skill.status === "held" && skill.evidence.length > 0) {
			effectiveHeld.add(skill.id);
		}
	}

	return skills.map((skill) => {
		const prereqsHeld = skill.prerequisites.every((prereqId) => effectiveHeld.has(prereqId));

		let nextStatus: SkillStatus;

		if (skill.status === "held" && skill.evidence.length > 0) {
			nextStatus = "held";
		} else if (!prereqsHeld) {
			nextStatus = "locked";
		} else if (skill.status === "checking") {
			nextStatus = "checking";
		} else {
			nextStatus = "ready";
		}

		if (nextStatus === skill.status) {
			return skill;
		}

		const original = byId.get(skill.id) ?? skill;

		return {
			...original,
			status: nextStatus,
		};
	});
}

export function applySkillTransition(skills: readonly Skill[], input: SkillTransitionInput): Skill[] {
	const current = skills.find((skill) => skill.id === input.skillId);

	if (current === undefined) {
		throw new SkillTransitionError(`Skill "${input.skillId}" not found.`);
	}

	const now = input.now ?? new Date().toISOString();
	const normalized = recomputeSkillStatuses(skills);
	const normalizedTarget = normalized.find((skill) => skill.id === input.skillId) ?? current;
	const byId = new Map<string, Skill>(normalized.map((skill) => [skill.id, skill]));
	const prereqsHeld = normalizedTarget.prerequisites.every((id) => byId.get(id)?.status === "held");

	let nextEvidence: readonly SkillEvidence[] = normalizedTarget.evidence;

	if (input.evidence !== undefined) {
		const summary = input.evidence.summary.trim();

		if (summary.length === 0) {
			throw new SkillTransitionError("Skill evidence summary must be non-empty.");
		}

		const evidenceItem: SkillEvidence = {
			id: `ev-${String(Date.now())}-${String(normalizedTarget.evidence.length + 1)}`,
			date: input.evidence.date ?? now,
			kind: input.evidence.kind,
			summary,
			...(input.evidence.verifiedBy !== undefined && input.evidence.verifiedBy.trim().length > 0
				? { verifiedBy: input.evidence.verifiedBy.trim() }
				: {}),
		};

		nextEvidence = [...normalizedTarget.evidence, evidenceItem];
	}

	if (input.targetStatus === "held" && nextEvidence.length === 0) {
		throw new SkillTransitionError(
			`Cannot mark skill "${current.title}" as Held without concrete evidence (check, BPM milestone, recording, or teacher verification).`,
		);
	}

	if ((input.targetStatus === "ready" || input.targetStatus === "checking") && !prereqsHeld) {
		const missingNames = normalizedTarget.prerequisites
			.filter((id) => byId.get(id)?.status !== "held")
			.map((id) => byId.get(id)?.title ?? id);

		throw new SkillTransitionError(
			`Cannot move "${current.title}" to ${input.targetStatus}: prerequisites not yet held (${missingNames.join(", ")}).`,
		);
	}

	const updated = normalized.map((skill) =>
		skill.id === input.skillId
			? parseSkill({
					...skill,
					status: input.targetStatus,
					evidence: [...nextEvidence],
					updatedAt: now,
				})
			: skill,
	);

	return recomputeSkillStatuses(updated);
}

export function computeMinimalDependencyTree(skills: readonly Skill[], targetSkillId: string): MinimalDependencyTree {
	const normalized = recomputeSkillStatuses(skills);
	const byId = new Map<string, Skill>(normalized.map((skill) => [skill.id, skill]));
	const target = byId.get(targetSkillId);

	if (target === undefined) {
		throw new SkillTransitionError(`Skill "${targetSkillId}" not found.`);
	}

	const visited = new Set<string>();
	const orderedAncestors: Skill[] = [];

	const visit = (skillId: string): void => {
		if (visited.has(skillId)) {
			return;
		}

		visited.add(skillId);
		const skill = byId.get(skillId);

		if (skill === undefined) {
			return;
		}

		for (const prereqId of skill.prerequisites) {
			visit(prereqId);
		}

		if (skill.id !== target.id) {
			orderedAncestors.push(skill);
		}
	};

	visit(target.id);

	const skippedHeld = orderedAncestors.filter((skill) => skill.status === "held");
	const missingAncestors = orderedAncestors.filter((skill) => skill.status !== "held");
	const missingSteps = target.status === "held" ? missingAncestors : [...missingAncestors, target];

	return {
		target,
		allAncestors: orderedAncestors,
		missingSteps,
		skippedHeld,
	};
}

export function layoutSkillsGraph(skills: readonly Skill[], selectedSkillId?: string | null): SkillGraphLayout {
	const normalized = recomputeSkillStatuses(skills);
	const byId = new Map<string, Skill>(normalized.map((skill) => [skill.id, skill]));
	const depthCache = new Map<string, number>();

	const getDepth = (id: string, stack = new Set<string>()): number => {
		const cached = depthCache.get(id);

		if (cached !== undefined) {
			return cached;
		}

		if (stack.has(id)) {
			return 0;
		}

		const skill = byId.get(id);

		if (skill === undefined || skill.prerequisites.length === 0) {
			depthCache.set(id, 0);

			return 0;
		}

		const nextStack = new Set(stack);
		nextStack.add(id);

		let maxPrereqDepth = -1;

		for (const prereqId of skill.prerequisites) {
			if (byId.has(prereqId)) {
				maxPrereqDepth = Math.max(maxPrereqDepth, getDepth(prereqId, nextStack));
			}
		}

		const depth = maxPrereqDepth + 1;
		depthCache.set(id, depth);

		return depth;
	};

	const columns = new Map<number, Skill[]>();

	for (const skill of normalized) {
		const col = getDepth(skill.id);
		const list = columns.get(col) ?? [];
		list.push(skill);
		columns.set(col, list);
	}

	const nodeWidth = 196;
	const nodeHeight = 70;
	const colGap = 64;
	const rowGap = 22;
	const padX = 24;
	const padY = 24;

	const nodes: SkillGraphNodeLayout[] = [];
	const nodeById = new Map<string, SkillGraphNodeLayout>();

	const sortedColIndices = [...columns.keys()].sort((a, b) => a - b);
	let maxRows = 1;

	for (const colIdx of sortedColIndices) {
		const colSkills = columns.get(colIdx) ?? [];
		maxRows = Math.max(maxRows, colSkills.length);

		for (let rowIdx = 0; rowIdx < colSkills.length; rowIdx += 1) {
			const skill = colSkills[rowIdx];

			if (skill === undefined) {
				continue;
			}

			const x = padX + colIdx * (nodeWidth + colGap);
			const y = padY + rowIdx * (nodeHeight + rowGap);

			const layout: SkillGraphNodeLayout = {
				skill,
				column: colIdx,
				row: rowIdx,
				x,
				y,
				width: nodeWidth,
				height: nodeHeight,
			};

			nodes.push(layout);
			nodeById.set(skill.id, layout);
		}
	}

	const edges: SkillGraphEdgeLayout[] = [];

	for (const node of nodes) {
		for (const prereqId of node.skill.prerequisites) {
			const from = nodeById.get(prereqId);

			if (from === undefined) {
				continue;
			}

			const x1 = from.x + from.width;
			const y1 = from.y + from.height / 2;
			const x2 = node.x;
			const y2 = node.y + node.height / 2;
			const cx = (x1 + x2) / 2;

			const highlighted = selectedSkillId === node.skill.id || selectedSkillId === from.skill.id;

			edges.push({
				fromId: from.skill.id,
				toId: node.skill.id,
				path: `M ${String(x1)} ${String(y1)} C ${String(cx)} ${String(y1)}, ${String(cx)} ${String(y2)}, ${String(x2)} ${String(y2)}`,
				highlighted,
			});
		}
	}

	const colCount = Math.max(1, sortedColIndices.length);
	const width = padX * 2 + colCount * nodeWidth + Math.max(0, colCount - 1) * colGap;
	const height = padY * 2 + maxRows * nodeHeight + Math.max(0, maxRows - 1) * rowGap;

	return {
		nodes,
		edges,
		width,
		height,
	};
}

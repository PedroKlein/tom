import {
	parseSkill,
	type Skill,
	type SkillDomain,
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

interface StarterSkillSeed {
	readonly id: string;
	readonly title: string;
	readonly domain: SkillDomain;
	readonly prerequisites: readonly string[];
	readonly terms: Readonly<Record<string, string>>;
	readonly notes: string;
}

const STARTER_SKILL_SEEDS: readonly StarterSkillSeed[] = [
	{
		id: "triads-7th-chords",
		title: "Triads & 7th Chords",
		domain: "theory",
		prerequisites: [],
		terms: { en: "Triads & 7th Chords", "pt-BR": "Tríades e Tétrades (7ª)" },
		notes: "Build and recognize major, minor, diminished, half-diminished, and dominant 7th chords.",
	},
	{
		id: "tritone-resolution",
		title: "Tritone Resolution (V7 → I)",
		domain: "theory",
		prerequisites: ["triads-7th-chords"],
		terms: { en: "Tritone Resolution", "pt-BR": "Resolução do Trítono (V7 → I)" },
		notes: "Resolve the 3rd up by half-step and 7th down by half-step into the tonic chord.",
	},
	{
		id: "deceptive-cadence",
		title: "Deceptive Cadence (V7 → vi)",
		domain: "theory",
		prerequisites: ["triads-7th-chords"],
		terms: { en: "Deceptive Cadence", "pt-BR": "Cadência de Engano (V7 → vi)" },
		notes: "Hear and voice-lead V7 resolving to vi or bVI instead of I.",
	},
	{
		id: "secondary-dominants",
		title: "Secondary Dominants",
		domain: "theory",
		prerequisites: ["tritone-resolution", "deceptive-cadence"],
		terms: { en: "Secondary Dominants", "pt-BR": "Dominantes Secundários (V7/ii, V7/IV, V7/V)" },
		notes: "Tonicize diatonic degrees using V7/ii, V7/IV, V7/V, and V7/vi in Bossa Nova and Jazz.",
	},
	{
		id: "tritone-substitution",
		title: "Tritone Substitution (♭II7 → I)",
		domain: "theory",
		prerequisites: ["secondary-dominants"],
		terms: { en: "Tritone Substitution", "pt-BR": "SubV7 / Substituição de Trítono (♭II7 → I)" },
		notes: "Swap V7 with bII7 sharing the same tritone guide tones for chromatic bass motion.",
	},
	{
		id: "voice-leading-common-tones",
		title: "Common-Tone Voice Leading",
		domain: "theory",
		prerequisites: ["triads-7th-chords"],
		terms: { en: "Voice Leading", "pt-BR": "Condução de Vozes e Notas Comuns" },
		notes: "Retain common tones across chord changes to achieve smooth Bossa Nova and Jazz inner lines.",
	},
	{
		id: "treble-clef-reading",
		title: "Treble Clef Reading",
		domain: "reading",
		prerequisites: [],
		terms: { en: "Treble Clef Reading", "pt-BR": "Leitura em Clave de Sol" },
		notes: "Read melodies and chord tones fluently in treble clef (G4 anchor).",
	},
	{
		id: "bass-clef-anchors",
		title: "Bass Clef Anchors",
		domain: "reading",
		prerequisites: ["treble-clef-reading"],
		terms: { en: "Bass Clef Anchors", "pt-BR": "Referências na Clave de Fá" },
		notes: "Navigate bass clef fluently using F3, C3, and G2 landmarks.",
	},
	{
		id: "grand-staff-sight-reading",
		title: "Grand Staff Sight-Reading",
		domain: "reading",
		prerequisites: ["bass-clef-anchors"],
		terms: { en: "Grand Staff Sight-Reading", "pt-BR": "Leitura à Primeira Vista em Pauta Dupla" },
		notes: "Read both hands simultaneously across treble and bass staves in steady pulse.",
	},
	{
		id: "bossa-batida-90",
		title: "Bossa Batida at 90 BPM",
		domain: "rhythm",
		prerequisites: [],
		terms: { en: "Bossa Nova Batida", "pt-BR": "Batida de Bossa Nova a 90 BPM" },
		notes: "Hold steady thumb pulse on beats 1 and 2 with syncopated i-m-a chords across the barline.",
	},
	{
		id: "thumb-bass-independence",
		title: "Thumb-Bass Independence",
		domain: "guitar",
		prerequisites: ["bossa-batida-90"],
		terms: { en: "Thumb-Bass Independence", "pt-BR": "Independência do Polegar (Baixo)" },
		notes: "Alternate root-fifth and chromatic bass notes cleanly while upper fingers hold syncopation.",
	},
	{
		id: "walking-bass-guitar",
		title: "Walking Bass on Guitar",
		domain: "guitar",
		prerequisites: ["thumb-bass-independence"],
		terms: { en: "Walking Bass on Guitar", "pt-BR": "Baixo Caminhando no Violão" },
		notes: "Connect chord roots with quarter-note chromatic and diatonic passing tones under chord stabs.",
	},
	{
		id: "classical-pima-arpeggios",
		title: "Classical p-i-m-a Arpeggios",
		domain: "guitar",
		prerequisites: [],
		terms: { en: "Classical p-i-m-a Arpeggios", "pt-BR": "Arpejos Eruditos p-i-m-a" },
		notes: "Even tone and planted right-hand preparation across Giuliani and Villa-Lobos patterns.",
	},
	{
		id: "piano-shell-voicings",
		title: "Piano Shell Voicings (3 & 7)",
		domain: "piano",
		prerequisites: ["triads-7th-chords"],
		terms: { en: "Shell Voicings", "pt-BR": "Aberturas Essenciais (3ª e 7ª)" },
		notes: "Play root-3rd-7th and rootless guide-tone voicings smoothly through ii-V-I cycles.",
	},
	{
		id: "piano-two-hand-comping",
		title: "Two-Hand Bossa Comping",
		domain: "piano",
		prerequisites: ["piano-shell-voicings", "bass-clef-anchors"],
		terms: { en: "Two-Hand Comping", "pt-BR": "Acompanhamento a Duas Mãos" },
		notes: "Combine steady left-hand bass pulse with syncopated right-hand extended voicings.",
	},
	{
		id: "functional-scale-degrees",
		title: "Functional Scale Degrees",
		domain: "ear",
		prerequisites: [],
		terms: { en: "Functional Scale Degrees", "pt-BR": "Graus Funcionais da Escala" },
		notes: "Recognize scale degrees 1 through 7 in tonal context by ear.",
	},
	{
		id: "cadence-ear-recognition",
		title: "Cadence & V7 Ear Recognition",
		domain: "ear",
		prerequisites: ["functional-scale-degrees", "tritone-resolution"],
		terms: { en: "Cadence Ear Recognition", "pt-BR": "Percepção de Cadências e Dominantes" },
		notes: "Distinguish authentic, deceptive, plagal, and secondary-dominant cadences by ear.",
	},
	{
		id: "vocal-pitch-control",
		title: "Intimate Vocal Pitch Control",
		domain: "vocal",
		prerequisites: ["functional-scale-degrees"],
		terms: { en: "Vocal Pitch Control", "pt-BR": "Controle de Afinação Vocal" },
		notes: "Sustain centered pitch with minimal vibrato and relaxed phrasing behind the beat.",
	},
	{
		id: "lufs-headroom",
		title: "LUFS & True-Peak Headroom",
		domain: "mixing",
		prerequisites: [],
		terms: { en: "LUFS & Headroom", "pt-BR": "LUFS e Folga de Pico Verdadeiro" },
		notes: "Measure ITU-R BS.1770-4 integrated loudness and maintain clean headroom below -1.0 dBTP.",
	},
	{
		id: "dynamic-eq-300hz",
		title: "Acoustic Clarity EQ (250–350 Hz)",
		domain: "mixing",
		prerequisites: ["lufs-headroom"],
		terms: { en: "Dynamic EQ 250–350 Hz", "pt-BR": "EQ Dinâmica 250–350 Hz (Clareza)" },
		notes: "Tame nylon guitar body resonance gently so voice and acoustic guitar share the midrange.",
	},
];

export function createStarterSkills(now = new Date().toISOString()): Skill[] {
	const raw = STARTER_SKILL_SEEDS.map((seed) =>
		parseSkill({
			id: seed.id,
			title: seed.title,
			domain: seed.domain,
			status: seed.prerequisites.length === 0 ? "ready" : "locked",
			prerequisites: [...seed.prerequisites],
			evidence: [],
			terms: { ...seed.terms },
			notes: seed.notes,
			createdAt: now,
			updatedAt: now,
		}),
	);

	return recomputeSkillStatuses(raw);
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

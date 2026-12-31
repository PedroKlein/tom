import type { Skill, SkillDomain } from "../domain/index.ts";
import { applySkillTransition, computeMinimalDependencyTree, recomputeSkillStatuses } from "./skills-graph.ts";

export interface LevelProbeChoice {
	readonly id: string;
	readonly label: string;
}

export interface LevelProbeAudioChord {
	readonly label: string;
	readonly roman: string;
	readonly highlighted?: boolean;
	readonly midiNotes: readonly number[];
	readonly durationMs: number;
}

export interface LevelProbeItem {
	readonly id: string;
	readonly skillId: string;
	readonly domain: SkillDomain;
	readonly title: string;
	readonly subtitle: string;
	readonly prompt: string;
	readonly alphaTex: string;
	readonly keySignature: string;
	readonly audioSequence: readonly LevelProbeAudioChord[];
	readonly interactiveMode: "keyboard" | "choice";
	readonly targetPitchClasses?: readonly string[];
	readonly choices: readonly LevelProbeChoice[];
	readonly correctChoiceId: string;
	readonly thinkOutLoudPrompt: string;
	readonly thinkOutLoudPlaceholder: string;
	readonly keywordsHint: readonly string[];
}

export interface LevelProbeResponse {
	readonly probeId: string;
	readonly selectedChoiceId?: string;
	readonly selectedNotes?: readonly string[];
	readonly thinkOutLoud?: string;
	readonly markedAsGap?: boolean;
}

export interface LevelProbeEvaluation {
	readonly probeId: string;
	readonly skillId: string;
	readonly passed: boolean;
	readonly gapFlagged: boolean;
	readonly feedback: string;
	readonly evidenceSummary: string;
}

export interface LevelProbeSubmissionOutcome {
	readonly skills: readonly Skill[];
	readonly evaluations: readonly LevelProbeEvaluation[];
	readonly heldSkillIds: readonly string[];
	readonly gapSkillIds: readonly string[];
	readonly minimalStudyPlan: readonly Skill[];
	readonly skippedHeldSkills: readonly Skill[];
}

export const LEVEL_PROBE_ITEMS: readonly LevelProbeItem[] = [
	{
		id: "probe-treble-reading",
		skillId: "treble-clef-reading",
		domain: "reading",
		title: "Read this 2-bar melody in treble clef",
		subtitle: "STUDY DIAGNOSTIC · SHEET READING",
		prompt: "Listen to the phrase and identify the highlighted top note in bar 2.",
		alphaTex: "\\tempo 96 . :4 C4 E4 G4 B4 | :2 C5 B4 |",
		keySignature: "C",
		audioSequence: [
			{ label: "C4", roman: "1", midiNotes: [60], durationMs: 420 },
			{ label: "E4", roman: "3", midiNotes: [64], durationMs: 420 },
			{ label: "G4", roman: "5", midiNotes: [67], durationMs: 420 },
			{ label: "B4", roman: "7", midiNotes: [71], durationMs: 420 },
			{ label: "C5", roman: "8", highlighted: true, midiNotes: [72], durationMs: 700 },
		],
		interactiveMode: "choice",
		choices: [
			{ id: "a4", label: "A4 (second space)" },
			{ id: "c5", label: "C5 (third space)" },
			{ id: "e5", label: "E5 (fourth space)" },
			{ id: "g4", label: "G4 (second line)" },
		],
		correctChoiceId: "c5",
		thinkOutLoudPrompt: "How did you locate that note on the treble staff?",
		thinkOutLoudPlaceholder: "e.g. Counted up from the G line or recognized the third space C5 anchor…",
		keywordsHint: ["space", "anchor", "g", "c5"],
	},
	{
		id: "probe-triads-7th",
		skillId: "triads-7th-chords",
		domain: "theory",
		title: "Identify & spell a Dm7 chord",
		subtitle: "STUDY DIAGNOSTIC · CHORD CONSTRUCTION",
		prompt: "Click the four pitch classes of Dm7 on the keyboard or select its spelling.",
		alphaTex: "\\tempo 84 . :1 (D4 F4 A4 C5) |",
		keySignature: "C",
		audioSequence: [{ label: "Dm7", roman: "ii7", highlighted: true, midiNotes: [62, 65, 69, 72], durationMs: 1200 }],
		interactiveMode: "keyboard",
		targetPitchClasses: ["D", "F", "A", "C"],
		choices: [
			{ id: "dm7", label: "D – F – A – C (minor 7th)" },
			{ id: "dmaj7", label: "D – F# – A – C# (major 7th)" },
			{ id: "d7", label: "D – F# – A – C (dominant 7th)" },
		],
		correctChoiceId: "dm7",
		thinkOutLoudPrompt: "What distinguishes a minor 7th chord from a dominant 7th chord?",
		thinkOutLoudPlaceholder: "e.g. Minor 3rd (F instead of F#) plus a minor 7th (C)…",
		keywordsHint: ["minor", "3rd", "7th", "f"],
	},
	{
		id: "probe-cadence-tritone",
		skillId: "tritone-resolution",
		domain: "theory",
		title: "Read & hear this cadence in C major",
		subtitle: "STUDY DIAGNOSTIC · HARMONY & SHEET MUSIC",
		prompt: "Play or click the notes of the highlighted chord (G7) and explain why it pulls into Cmaj7.",
		alphaTex: "\\tempo 86 . :2 (D4 F4 A4 C5) (F4 G4 B4 D5) | :1 (E4 G4 B4 C5) |",
		keySignature: "C",
		audioSequence: [
			{ label: "Dm7", roman: "ii7", midiNotes: [62, 65, 69, 72], durationMs: 800 },
			{ label: "G7", roman: "V7", highlighted: true, midiNotes: [65, 67, 71, 74], durationMs: 900 },
			{ label: "Cmaj7", roman: "Imaj7", midiNotes: [64, 67, 71, 72], durationMs: 1100 },
		],
		interactiveMode: "keyboard",
		targetPitchClasses: ["F", "G", "B", "D"],
		choices: [
			{ id: "g7", label: "V7 (G7: G – B – D – F)" },
			{ id: "fmaj7", label: "IVmaj7 (Fmaj7: F – A – C – E)" },
			{ id: "am7", label: "vi7 (Am7: A – C – E – G)" },
		],
		correctChoiceId: "g7",
		thinkOutLoudPrompt: "In your own words, why does this chord pull so strongly into Cmaj7?",
		thinkOutLoudPlaceholder:
			"e.g. The B wants to go up a half-step to C, and the F pulls down to E — that tritone tension resolves into Cmaj7.",
		keywordsHint: ["tritone", "b", "c", "f", "e", "resolve", "leading"],
	},
	{
		id: "probe-bass-clef",
		skillId: "bass-clef-anchors",
		domain: "reading",
		title: "Read this bass line anchor in F clef",
		subtitle: "STUDY DIAGNOSTIC · BASS CLEF READING",
		prompt: "Hear the walking bass motion and identify the anchor note between the two dots of the bass clef.",
		alphaTex: "\\tempo 88 . \\clef F4 :4 C3 E3 F3 G3 | :1 C3 |",
		keySignature: "C",
		audioSequence: [
			{ label: "C3", roman: "I", midiNotes: [48], durationMs: 480 },
			{ label: "E3", roman: "3", midiNotes: [52], durationMs: 480 },
			{ label: "F3", roman: "4", highlighted: true, midiNotes: [53], durationMs: 560 },
			{ label: "G3", roman: "5", midiNotes: [55], durationMs: 480 },
			{ label: "C3", roman: "I", midiNotes: [48], durationMs: 800 },
		],
		interactiveMode: "choice",
		choices: [
			{ id: "f3", label: "F3 (fourth line — F clef anchor)" },
			{ id: "d3", label: "D3 (third line)" },
			{ id: "a2", label: "A2 (first space)" },
		],
		correctChoiceId: "f3",
		thinkOutLoudPrompt: "What landmark helps you read bass clef quickly when sight-reading?",
		thinkOutLoudPlaceholder: "e.g. The two dots surround the fourth line F3…",
		keywordsHint: ["f3", "dots", "fourth"],
	},
	{
		id: "probe-bossa-syncopation",
		skillId: "bossa-batida-90",
		domain: "rhythm",
		title: "Hear the Bossa Nova batida syncopation",
		subtitle: "STUDY DIAGNOSTIC · RHYTHM & GROOVE",
		prompt:
			"Listen to the João Gilberto pattern and identify what the fingers (i-m-a) do against the steady thumb pulse.",
		alphaTex: "\\tempo 92 . :8 D3 (F#4 A4 C#5) :16 r (F#4 A4 C#5) :8 A2 (F#4 A4 C#5) |",
		keySignature: "D",
		audioSequence: [
			{ label: "p + ima", roman: "1", midiNotes: [50, 66, 69, 73], durationMs: 360 },
			{ label: "ima", roman: "1a", highlighted: true, midiNotes: [66, 69, 73], durationMs: 360 },
			{ label: "p", roman: "2", midiNotes: [45], durationMs: 300 },
			{ label: "ima", roman: "2&", highlighted: true, midiNotes: [66, 69, 73], durationMs: 420 },
		],
		interactiveMode: "choice",
		choices: [
			{ id: "syncopated", label: "Thumb holds steady beats while i-m-a anticipates off-beats across the barline" },
			{ id: "unison", label: "Thumb and fingers strike only on beats 1 and 3 together" },
			{ id: "waltz", label: "Three equal waltz quarter notes per bar" },
		],
		correctChoiceId: "syncopated",
		thinkOutLoudPrompt: "Where do you feel the anticipation when playing a Bossa batida?",
		thinkOutLoudPlaceholder: "e.g. On the 16th-note 'a' pushing gently into beat 2 and the next bar…",
		keywordsHint: ["syncop", "anticip", "thumb", "pulse"],
	},
];

function normalizePitchClass(raw: string): string {
	const cleaned = raw.trim().toUpperCase().replace(/\d+$/u, "");

	return cleaned.replace("♯", "#").replace("♭", "b");
}

function pitchClassSetsEqual(selected: readonly string[], target: readonly string[]): boolean {
	const sel = new Set(selected.map(normalizePitchClass).filter((value) => value.length > 0));
	const tgt = new Set(target.map(normalizePitchClass));

	if (sel.size !== tgt.size) {
		return false;
	}

	for (const note of tgt) {
		if (!sel.has(note)) {
			return false;
		}
	}

	return true;
}

export function evaluateProbeResponse(item: LevelProbeItem, response: LevelProbeResponse): LevelProbeEvaluation {
	if (response.markedAsGap === true) {
		return {
			probeId: item.id,
			skillId: item.skillId,
			passed: false,
			gapFlagged: true,
			feedback: `Marked "${item.title}" as a gap — added to your minimal study plan.`,
			evidenceSummary: `Level Probe gap flagged on "${item.title}".`,
		};
	}

	const choiceMatches = response.selectedChoiceId !== undefined && response.selectedChoiceId === item.correctChoiceId;

	const keyboardMatches =
		item.targetPitchClasses !== undefined &&
		response.selectedNotes !== undefined &&
		response.selectedNotes.length > 0 &&
		pitchClassSetsEqual(response.selectedNotes, item.targetPitchClasses);

	const passed = item.interactiveMode === "keyboard" ? keyboardMatches || choiceMatches : choiceMatches;

	const thinkNote = response.thinkOutLoud?.trim() ?? "";

	if (passed) {
		const evidenceDetail =
			thinkNote.length > 0
				? `Passed Level Probe "${item.title}" — reflection: "${thinkNote.slice(0, 140)}"`
				: `Passed Level Probe "${item.title}" (${keyboardMatches ? "keyboard pitches verified" : "choice verified"}).`;

		return {
			probeId: item.id,
			skillId: item.skillId,
			passed: true,
			gapFlagged: false,
			feedback: `Confirmed — "${item.title}" passed. Skill marked Held with check evidence.`,
			evidenceSummary: evidenceDetail,
		};
	}

	return {
		probeId: item.id,
		skillId: item.skillId,
		passed: false,
		gapFlagged: true,
		feedback: `Gap found on "${item.title}" — queued into your minimal dependency plan.`,
		evidenceSummary: `Level Probe check incomplete on "${item.title}".`,
	};
}

export function applyProbeSubmission(
	skills: readonly Skill[],
	responses: readonly LevelProbeResponse[],
	now = new Date().toISOString(),
): LevelProbeSubmissionOutcome {
	const itemById = new Map<string, LevelProbeItem>(LEVEL_PROBE_ITEMS.map((item) => [item.id, item]));
	let working = recomputeSkillStatuses(skills);
	const evaluations: LevelProbeEvaluation[] = [];
	const heldSkillIds: string[] = [];
	const gapSkillIds: string[] = [];

	for (const response of responses) {
		const item = itemById.get(response.probeId);

		if (item === undefined) {
			continue;
		}

		const evaluation = evaluateProbeResponse(item, response);
		evaluations.push(evaluation);

		const exists = working.some((skill) => skill.id === item.skillId);

		if (!exists) {
			continue;
		}

		if (evaluation.passed) {
			working = applySkillTransition(working, {
				skillId: item.skillId,
				targetStatus: "held",
				evidence: {
					kind: "check",
					summary: evaluation.evidenceSummary,
					date: now,
				},
				now,
			});

			heldSkillIds.push(item.skillId);
		} else {
			gapSkillIds.push(item.skillId);

			const skill = working.find((candidate) => candidate.id === item.skillId);

			if (skill?.status === "ready") {
				working = applySkillTransition(working, {
					skillId: item.skillId,
					targetStatus: "checking",
					now,
				});
			}
		}
	}

	// Build minimal dependency study plan for flagged gaps (or next unheld skills), skipping already-held skills.
	const planMap = new Map<string, Skill>();
	const skippedMap = new Map<string, Skill>();

	const targetIds =
		gapSkillIds.length > 0
			? gapSkillIds
			: working.filter((skill) => skill.status === "ready" || skill.status === "checking").map((s) => s.id);

	for (const targetId of targetIds) {
		if (!working.some((skill) => skill.id === targetId)) {
			continue;
		}

		const tree = computeMinimalDependencyTree(working, targetId);

		for (const step of tree.missingSteps) {
			planMap.set(step.id, step);
		}

		for (const skipped of tree.skippedHeld) {
			skippedMap.set(skipped.id, skipped);
		}
	}

	for (const skill of working) {
		if (skill.status === "held") {
			skippedMap.set(skill.id, skill);
		}
	}

	return {
		skills: working,
		evaluations,
		heldSkillIds,
		gapSkillIds,
		minimalStudyPlan: [...planMap.values()],
		skippedHeldSkills: [...skippedMap.values()],
	};
}

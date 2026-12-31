import type { RenderBlock, StudyFile, StudyKind } from "../library/index.ts";
import { earExamples } from "./ear.ts";
import { explanationExamples } from "./explanation.ts";
import { genreExamples } from "./genre.ts";
import { planExamples } from "./plan.ts";
import { probeExamples } from "./probe.ts";
import { rhythmExamples } from "./rhythm.ts";
import { skillPathExamples } from "./skill-path.ts";
import { techniqueExamples } from "./technique.ts";
import { visualExamples } from "./visual.ts";
import { vocabularyExamples } from "./vocabulary.ts";

export interface FormatExample {
	readonly kind: StudyKind;
	readonly title: string;
	readonly note: string;
	readonly files: readonly StudyFile[];
	readonly blocks: readonly RenderBlock[];
	readonly uncertainty?: string;
}

const EXAMPLES: Readonly<Record<StudyKind, readonly FormatExample[]>> = {
	genre: genreExamples,
	rhythm: rhythmExamples,
	technique: techniqueExamples,
	ear: earExamples,
	vocabulary: vocabularyExamples,
	"skill-path": skillPathExamples,
	probe: probeExamples,
	explanation: explanationExamples,
	plan: planExamples,
	visual: visualExamples,
};

export function formatExamples(kind: StudyKind): readonly FormatExample[] {
	return EXAMPLES[kind];
}

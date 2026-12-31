import {
	DomainValidationError,
	parseDrill,
	parseEarDrill,
	parseGenre,
	parseMotif,
	parseRhythmPattern,
	parseSkill,
} from "../domain/index.ts";
import {
	expectArray,
	expectEnum,
	expectNumber,
	expectOptionalString,
	expectRecord,
	expectString,
	expectStringArray,
} from "../domain/validate.ts";
import {
	BLOCK_TYPES,
	type BlockType,
	INSTRUMENT_VIEWS,
	LINKABLE_COLLECTIONS,
	PRACTICE_CONTROLS,
	type RenderBlock,
	type StudyFile,
	type StudyKind,
} from "./types.ts";

const FILE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}\.(alphatex|musicxml|md|json|html)$/;
const MAX_FILES = 24;
const MAX_FILE_BYTES = 512 * 1024;

export const MAIN_PAYLOAD_FILE: Readonly<Record<StudyKind, string | undefined>> = {
	genre: "genre.json",
	rhythm: "rhythm-pattern.json",
	technique: "drill.json",
	ear: "ear-drill.json",
	vocabulary: "motif.json",
	"skill-path": "skill-path.json",
	probe: "probe.json",
	explanation: "explanation.md",
	plan: "plan.json",
	visual: undefined,
};

const BLOCK_FILE_EXTENSIONS: Readonly<Record<BlockType, readonly string[] | undefined>> = {
	score: [".alphatex", ".musicxml"],
	"rhythm-grid": [".json"],
	instrument: [".alphatex", ".musicxml", ".json"],
	audio: [".alphatex", ".musicxml", ".json"],
	check: [".json"],
	text: [".md"],
	"practice-controls": [".json"],
	visual: [".html"],
	link: undefined,
};

export const PROBE_RESPONSE_KINDS = ["multiple-choice", "notes", "timing", "open"] as const;

const FORBIDDEN_STUDY_KEYS = new Set([
	"compositionId",
	"compositionIds",
	"lyrics",
	"aiSuggestion",
	"aiSuggestions",
	"aiDraft",
	"generatedLyrics",
	"generatedMelody",
	"generatedHarmony",
	"suggestedLyrics",
	"suggestedMelody",
	"suggestedHarmony",
]);

export class StudyValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "StudyValidationError";
	}
}

function fail(message: string): never {
	throw new StudyValidationError(message);
}

function rethrowAsStudy<T>(fn: () => T, label: string): T {
	try {
		return fn();
	} catch (error) {
		if (error instanceof DomainValidationError) {
			fail(`${label}: ${error.message}`);
		}

		throw error;
	}
}

function assertNoCompositionKeys(value: unknown, at: string): void {
	if (Array.isArray(value)) {
		value.forEach((item, index) => {
			assertNoCompositionKeys(item, `${at}[${String(index)}]`);
		});

		return;
	}

	if (typeof value !== "object" || value === null) {
		return;
	}

	for (const [key, entry] of Object.entries(value)) {
		if (FORBIDDEN_STUDY_KEYS.has(key)) {
			fail(`${at}.${key}: study material cannot target or carry composition content`);
		}

		assertNoCompositionKeys(entry, `${at}.${key}`);
	}
}

function parseJsonFile(file: StudyFile): unknown {
	try {
		return JSON.parse(file.content) as unknown;
	} catch {
		return fail(`${file.name}: invalid JSON`);
	}
}

function parseSkillPath(value: unknown, field: string): void {
	const rec = expectRecord(value, field);
	const skills = expectArray(rec["skills"], `${field}.skills`, (item, itemField) => parseSkill(item, itemField));

	if (skills.length === 0) {
		fail(`${field}.skills: a skill path needs at least one step`);
	}

	for (const skill of skills) {
		if (skill.evidence.length > 0 || skill.status === "held") {
			fail(`${field}: a study item cannot carry mastery evidence; held skills live in learner/skills.json`);
		}
	}
}

function parseProbe(value: unknown, field: string): void {
	const rec = expectRecord(value, field);
	expectString(rec["task"], `${field}.task`);
	const responseKind = expectEnum(rec["responseKind"], PROBE_RESPONSE_KINDS, `${field}.responseKind`);

	if (responseKind === "multiple-choice") {
		const choices = expectStringArray(rec["choices"], `${field}.choices`);
		expectNumber(rec["answerIndex"], `${field}.answerIndex`, { integer: true, min: 0, max: choices.length - 1 });
	}

	if (responseKind === "open") {
		expectString(rec["rubric"], `${field}.rubric`);
	}

	expectOptionalString(rec["instrumentId"], `${field}.instrumentId`);
}

function parsePlan(value: unknown, field: string): void {
	const rec = expectRecord(value, field);

	const steps = expectArray(rec["steps"], `${field}.steps`, (item, itemField) => {
		const step = expectRecord(item, itemField);
		expectString(step["studyId"], `${itemField}.studyId`);
		expectOptionalString(step["note"], `${itemField}.note`);

		return step;
	});

	if (steps.length === 0) {
		fail(`${field}.steps: a plan needs at least one step`);
	}
}

const JSON_PAYLOAD_PARSERS: Partial<Record<StudyKind, (value: unknown, field: string) => unknown>> = {
	genre: parseGenre,
	rhythm: parseRhythmPattern,
	technique: parseDrill,
	ear: parseEarDrill,
	vocabulary: parseMotif,
	"skill-path": parseSkillPath,
	probe: parseProbe,
	plan: parsePlan,
};

function validateFileShape(file: StudyFile): void {
	if (!FILE_NAME_RE.test(file.name)) {
		fail(`unsafe or unsupported study file name "${file.name}"`);
	}

	if (Buffer.byteLength(file.content, "utf8") > MAX_FILE_BYTES) {
		fail(`${file.name}: file exceeds ${String(MAX_FILE_BYTES)} bytes`);
	}

	if (file.name.endsWith(".json")) {
		assertNoCompositionKeys(parseJsonFile(file), file.name);
	}

	if (file.name.endsWith(".musicxml") && !/<score-(partwise|timewise)\b/.test(file.content)) {
		fail(`${file.name}: not a MusicXML score`);
	}

	if (file.content.trim().length === 0) {
		fail(`${file.name}: file is empty`);
	}
}

export function parseRenderBlock(value: unknown, field: string): RenderBlock {
	return rethrowAsStudy(() => {
		const rec = expectRecord(value, field);
		const type = expectEnum(rec["type"], BLOCK_TYPES, `${field}.type`);
		const title = expectOptionalString(rec["title"], `${field}.title`);
		const file = expectOptionalString(rec["file"], `${field}.file`);
		let entity: RenderBlock["entity"];

		if (rec["entity"] !== undefined) {
			const ref = expectRecord(rec["entity"], `${field}.entity`);

			entity = {
				collection: expectEnum(ref["collection"], LINKABLE_COLLECTIONS, `${field}.entity.collection`),
				id: expectString(ref["id"], `${field}.entity.id`),
			};
		}

		const view = rec["view"] !== undefined ? expectEnum(rec["view"], INSTRUMENT_VIEWS, `${field}.view`) : undefined;

		const controls =
			rec["controls"] !== undefined
				? expectArray(rec["controls"], `${field}.controls`, (item, itemField) =>
						expectEnum(item, PRACTICE_CONTROLS, itemField),
					)
				: undefined;

		if (type === "link" && entity === undefined) {
			fail(`${field}: a link block needs an entity`);
		}

		if (type !== "link" && type !== "instrument" && type !== "practice-controls" && file === undefined) {
			fail(`${field}: a ${type} block needs a file`);
		}

		if (type === "instrument" && view === undefined) {
			fail(`${field}: an instrument block needs a view`);
		}

		if (type === "practice-controls" && (controls === undefined || controls.length === 0)) {
			fail(`${field}: practice controls need at least one control`);
		}

		return {
			type,
			...(title !== undefined ? { title } : {}),
			...(file !== undefined ? { file } : {}),
			...(entity !== undefined ? { entity } : {}),
			...(view !== undefined ? { view } : {}),
			...(controls !== undefined ? { controls } : {}),
		};
	}, "block");
}

export function validateStudyPayload(
	kind: StudyKind,
	files: readonly StudyFile[],
	blocks: readonly RenderBlock[],
): void {
	if (files.length === 0) {
		fail("a study revision needs at least one file");
	}

	if (files.length > MAX_FILES) {
		fail(`a study revision can hold at most ${String(MAX_FILES)} files`);
	}

	const names = new Set<string>();

	for (const file of files) {
		if (names.has(file.name)) {
			fail(`duplicate study file "${file.name}"`);
		}

		names.add(file.name);
		validateFileShape(file);
	}

	const mainName = MAIN_PAYLOAD_FILE[kind];

	if (mainName !== undefined) {
		const main = files.find((file) => file.name === mainName);

		if (main === undefined) {
			fail(`a ${kind} study needs ${mainName}`);
		}

		const parser = JSON_PAYLOAD_PARSERS[kind];

		if (parser !== undefined) {
			const parsed = parseJsonFile(main);
			rethrowAsStudy(() => parser(parsed, mainName), mainName);
		}
	} else if (!files.some((file) => file.name.endsWith(".html"))) {
		fail(`a ${kind} study needs an .html file`);
	}

	if (blocks.length === 0) {
		fail("a study revision needs at least one render block");
	}

	blocks.forEach((block, index) => {
		const label = `blocks[${String(index)}]`;
		const parsed = parseRenderBlock(block, label);

		if (parsed.file === undefined) {
			return;
		}

		if (!names.has(parsed.file)) {
			fail(`${label}: file "${parsed.file}" is not part of this revision`);
		}

		const allowed = BLOCK_FILE_EXTENSIONS[parsed.type] ?? [];

		if (!allowed.some((extension) => parsed.file?.endsWith(extension) === true)) {
			fail(`${label}: a ${parsed.type} block cannot render "${parsed.file}"`);
		}
	});
}

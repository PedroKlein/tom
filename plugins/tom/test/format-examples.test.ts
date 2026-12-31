import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDrill, parseGenre, parseRhythmPattern } from "../src/domain/index.ts";
import { formatExamples } from "../src/examples/index.ts";
import { STUDY_KINDS, type StudyKind } from "../src/library/index.ts";
import { validateStudyPayload } from "../src/library/payloads.ts";

function mainPayload(kind: StudyKind, name: string): unknown {
	const [example] = formatExamples(kind);
	const file = example?.files.find((candidate) => candidate.name === name);
	assert.ok(file, `${kind} example has ${name}`);

	return JSON.parse(file.content) as unknown;
}

describe("format examples", () => {
	for (const kind of STUDY_KINDS) {
		it(`${kind}: one or two valid examples with a note`, () => {
			const examples = formatExamples(kind);
			assert.ok(examples.length >= 1 && examples.length <= 2);

			for (const example of examples) {
				assert.equal(example.kind, kind);
				assert.ok(example.note.trim().length > 0);
				validateStudyPayload(kind, example.files, example.blocks);
			}
		});
	}

	it("moved v1 presets parse with their entity parsers", () => {
		assert.equal(parseRhythmPattern(mainPayload("rhythm", "rhythm-pattern.json")).id, "partido-alto");
		assert.equal(parseDrill(mainPayload("technique", "drill.json")).id, "giuliani-op1-pima");
		assert.equal(parseGenre(mainPayload("genre", "genre.json")).id, "samba");
	});

	it("technique example carries tempo-ladder and key-cycle controls", () => {
		const [example] = formatExamples("technique");
		const controls = example?.blocks.find((block) => block.type === "practice-controls")?.controls;
		assert.deepEqual(controls, ["tempo-ladder", "key-cycle"]);
	});
});

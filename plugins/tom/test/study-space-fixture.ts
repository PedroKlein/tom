import assert from "node:assert/strict";
import { formatExamples } from "../src/examples/index.ts";
import { type StudyKind, StudyStore, TopicStore } from "../src/library/index.ts";
import { TomLibraryStore } from "../src/store/index.ts";

export const TOPIC = "partido-alto";
const PERSON = { kind: "person", person: "pedro" } as const;
export const ACCEPTED_KINDS = ["rhythm", "technique", "probe", "skill-path", "visual", "genre", "ear"] as const;

export async function seedTopic(libraryDir: string): Promise<void> {
	const topics = new TopicStore(libraryDir);
	const studies = new StudyStore(libraryDir);

	await topics.createTopic({
		id: TOPIC,
		title: "Partido alto on nylon guitar",
		request: "I want partido alto on nylon guitar. I'm shaky on syncopation.",
		instrumentIds: ["nylon-guitar"],
	});

	await topics.addSources(TOPIC, [
		{ url: "https://example.org/partido-alto", note: "Partido alto primer", accessedAt: "2026-05-14T10:00:00.000Z" },
	]);

	const propose = async (kind: StudyKind, id: string): Promise<void> => {
		const example = formatExamples(kind)[0];
		assert.ok(example !== undefined, `no ${kind} example`);

		await studies.proposeStudy({
			id,
			kind,
			title: example.title,
			files: example.files,
			blocks: example.blocks,
			origin: { request: "partido alto on nylon" },
			agentRef: "test-session",
			...(example.uncertainty !== undefined ? { uncertainty: example.uncertainty } : {}),
		});

		await topics.addStudy(TOPIC, id);
	};

	for (const kind of ACCEPTED_KINDS) {
		await propose(kind, `study-${kind}`);
		await studies.acceptStudy({ id: `study-${kind}`, expectedRevision: "rev-1", actor: PERSON });
	}

	const explained = formatExamples("explanation")[0];
	assert.ok(explained !== undefined);
	await propose("explanation", "study-explanation");

	await studies.editStudy({
		id: "study-explanation",
		expectedRevision: "rev-1",
		actor: PERSON,
		files: explained.files.map((file) =>
			file.name === "explanation.md"
				? { ...file, content: "# Tritone substitution\n\nIn my words: the **bass** slides down a half step.\n" }
				: file,
		),
		blocks: explained.blocks,
	});

	await propose("vocabulary", "study-waiting");
	await propose("plan", "study-dropped");
	await studies.dropStudy({ id: "study-dropped", expectedRevision: "rev-1", actor: PERSON });
}

export async function seedPractice(libraryDir: string): Promise<void> {
	await seedTopic(libraryDir);
	const library = new TomLibraryStore(libraryDir);

	await library.saveInstrument({
		id: "nylon-guitar",
		name: "Nylon guitar",
		family: "guitar",
		bindings: {},
		defaultStageLayers: ["standard", "tab"],
		createdAt: "2026-05-14T10:00:00.000Z",
		updatedAt: "2026-05-14T10:00:00.000Z",
	});
}

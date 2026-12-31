import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Composition, RhythmPattern, Skill } from "../src/domain/index.ts";
import {
	LearnerStore,
	type PersonActor,
	type RenderBlock,
	StudyConflictError,
	type StudyFile,
	StudyStateError,
	StudyStore,
	StudyValidationError,
	TopicStore,
} from "../src/library/index.ts";
import { LIBRARY_COLLECTIONS, PathSafetyError, TomLibraryStore } from "../src/store/index.ts";

const NOW = "2026-05-01T10:00:00.000Z";
const PEDRO: PersonActor = { kind: "person", person: "person-pedro" };

function rhythm(overrides: Partial<RhythmPattern> = {}): RhythmPattern {
	return {
		id: "partido-alto",
		name: "Partido alto",
		meter: "2/4",
		subdivision: "sixteenth",
		bars: 2,
		bpmRange: { min: 56, max: 72 },
		lanes: [{ id: "thumb", label: "Thumb", role: "bass", steps: [2, 0, 0, 1, 0, 0, 1, 0] }],
		genreIds: ["samba"],
		createdAt: NOW,
		updatedAt: NOW,
		...overrides,
	};
}

function rhythmFiles(pattern: RhythmPattern = rhythm()): StudyFile[] {
	return [
		{ name: "rhythm-pattern.json", content: `${JSON.stringify(pattern, null, 2)}\n` },
		{ name: "notes.md", content: "Keep the thumb steady.\n" },
	];
}

const RHYTHM_BLOCKS: RenderBlock[] = [
	{ type: "rhythm-grid", file: "rhythm-pattern.json" },
	{ type: "text", file: "notes.md" },
];

const ORIGIN = { request: "Partido alto on nylon guitar", sessionId: "session-1" };

async function treeHash(dir: string): Promise<string> {
	const hash = createHash("sha256");

	const walk = async (current: string): Promise<void> => {
		const entries = (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));

		for (const entry of entries) {
			const full = path.join(current, entry.name);
			hash.update(path.relative(dir, full));

			if (entry.isDirectory()) {
				await walk(full);
			} else {
				hash.update(await readFile(full));
			}
		}
	};

	await walk(dir);

	return hash.digest("hex");
}

describe("study library", () => {
	let libraryDir = "";
	let studies: StudyStore;

	beforeEach(async () => {
		libraryDir = await mkdtemp(path.join(os.tmpdir(), "tom-study-"));
		studies = new StudyStore(libraryDir);
	});

	afterEach(async () => {
		await rm(libraryDir, { recursive: true, force: true });
	});

	async function propose(): Promise<void> {
		await studies.proposeStudy({
			kind: "rhythm",
			title: "Partido alto",
			instrumentIds: ["nylon"],
			origin: ORIGIN,
			agentRef: "session-1",
			files: rhythmFiles(),
			blocks: RHYTHM_BLOCKS,
			evidenceRefs: [{ kind: "practice", id: "log-1", source: "measured", at: NOW }],
			uncertainty: "Pattern taken from one source only.",
		});
	}

	it("writes a proposal as ordinary files and reads it back after a reload", async () => {
		await propose();

		const raw = JSON.parse(await readFile(path.join(libraryDir, "studies/partido-alto/item.json"), "utf8")) as {
			status: string;
		};

		assert.equal(raw.status, "proposed");

		assert.ok(
			(await readFile(path.join(libraryDir, "studies/partido-alto/rev-1/rhythm-pattern.json"), "utf8")).length,
		);

		const reloaded = new StudyStore(libraryDir);
		const item = await reloaded.getStudy("partido-alto");
		assert.ok(item !== undefined);
		assert.equal(item.purpose, "study");
		assert.deepEqual(item.creator, { kind: "agent", ref: "session-1" });
		assert.equal(item.pendingRevision, "rev-1");
		assert.equal(item.acceptedRevision, undefined);
		assert.equal(item.revisions[0]?.uncertainty, "Pattern taken from one source only.");
		assert.equal(item.revisions[0].evidenceRefs[0]?.source, "measured");

		const content = await reloaded.readRevision("partido-alto", "rev-1");
		assert.deepEqual(content.changedFiles, []);

		assert.deepEqual(
			content.files.map((file) => file.name),
			["rhythm-pattern.json", "notes.md"],
		);
	});

	it("accepts only the expected revision, by a person, and keeps the accepted revision through updates", async () => {
		await propose();

		await assert.rejects(
			studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-2", actor: PEDRO }),
			StudyConflictError,
		);

		await assert.rejects(
			studies.acceptStudy({
				id: "partido-alto",
				expectedRevision: "rev-1",
				actor: { kind: "agent", person: "x" } as unknown as PersonActor,
			}),
			StudyStateError,
		);

		const accepted = await studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO });
		assert.equal(accepted.status, "accepted");
		assert.equal(accepted.acceptedRevision, "rev-1");
		assert.deepEqual(accepted.revisions[0]?.decision?.by, "person-pedro");

		const revised = await studies.reviseStudy({
			id: "partido-alto",
			expectedAcceptedRevision: "rev-1",
			agentRef: "session-1",
			reason: "56 and 60 BPM clean; 64 uneven.",
			files: rhythmFiles(rhythm({ bpmRange: { min: 60, max: 64 } })),
			blocks: RHYTHM_BLOCKS,
		});

		assert.equal(revised.acceptedRevision, "rev-1");
		assert.equal(revised.pendingRevision, "rev-2");
		assert.equal(revised.revisions[1]?.basedOn, "rev-1");

		const accepted1 = await studies.readRevision("partido-alto", "rev-1");
		assert.match(accepted1.files[0]?.content ?? "", /"max": 72/);

		const diff = await studies.diffRevisions("partido-alto", "rev-1", "rev-2");
		const changed = diff.find((file) => file.name === "rhythm-pattern.json");
		assert.equal(changed?.change, "changed");
		assert.ok(changed.lines.some((line) => line.op === "add" && line.text.includes('"max": 64')));

		await assert.rejects(
			studies.reviseStudy({
				id: "partido-alto",
				expectedAcceptedRevision: null,
				agentRef: "session-1",
				reason: "stale",
				files: rhythmFiles(),
				blocks: RHYTHM_BLOCKS,
			}),
			StudyConflictError,
		);

		const final = await studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-2", actor: PEDRO });
		assert.equal(final.acceptedRevision, "rev-2");
		assert.equal(final.revisions[0]?.state, "superseded");
	});

	it("reports a conflict with a diff when an update is based on an old accepted revision", async () => {
		await propose();
		await studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO });

		await studies.editStudy({
			id: "partido-alto",
			expectedRevision: "rev-1",
			actor: PEDRO,
			files: rhythmFiles(rhythm({ name: "Partido alto (my edit)" })),
			blocks: RHYTHM_BLOCKS,
		});

		const error = await studies
			.reviseStudy({
				id: "partido-alto",
				expectedAcceptedRevision: "rev-1",
				agentRef: "session-1",
				reason: "next step",
				files: rhythmFiles(),
				blocks: RHYTHM_BLOCKS,
			})
			.then(
				() => undefined,
				(caught: unknown) => caught,
			);

		assert.ok(error instanceof StudyConflictError);
		assert.equal(error.actual, "rev-2");
		assert.ok(error.diff.some((file) => file.lines.some((line) => line.text.includes("my edit"))));
	});

	it("refuses to accept a proposal that no longer matches the accepted material, with a diff", async () => {
		await propose();
		await studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO });

		const revise = async (bars: number): Promise<void> => {
			const current = await studies.getStudy("partido-alto");

			await studies.reviseStudy({
				id: "partido-alto",
				expectedAcceptedRevision: current?.acceptedRevision ?? null,
				agentRef: "session-1",
				reason: `try ${String(bars)} bars`,
				files: rhythmFiles(rhythm({ bars })),
				blocks: RHYTHM_BLOCKS,
			});
		};

		await revise(3);
		await revise(5);

		const stale = await studies
			.acceptStudy({ id: "partido-alto", expectedRevision: "rev-2", actor: PEDRO })
			.catch((caught: unknown) => caught);

		assert.ok(stale instanceof StudyConflictError);
		assert.equal(stale.actual, "rev-3");

		assert.ok(
			stale.diff.some((file) => file.lines.some((line) => line.op === "add" && line.text.includes('"bars": 5'))),
		);

		await studies.editStudy({
			id: "partido-alto",
			expectedRevision: "rev-1",
			actor: PEDRO,
			files: rhythmFiles(rhythm({ name: "Mine" })),
			blocks: RHYTHM_BLOCKS,
		});

		const outdated = await studies
			.acceptStudy({ id: "partido-alto", expectedRevision: "rev-3", actor: PEDRO })
			.catch((caught: unknown) => caught);

		assert.ok(outdated instanceof StudyConflictError);
		assert.equal(outdated.actual, "rev-4");
		assert.ok(outdated.diff.some((file) => file.lines.some((line) => line.text.includes("Mine"))));
		assert.equal((await studies.getStudy("partido-alto"))?.acceptedRevision, "rev-4");

		await writeFile(path.join(libraryDir, "studies/partido-alto/rev-4/notes.md"), "Hand edit.\n");
		await assert.rejects(revise(6), /edited on disk/);
	});

	it("records a human edit as a new accepted human revision while keeping the original provenance", async () => {
		await propose();

		const edited = await studies.editStudy({
			id: "partido-alto",
			expectedRevision: "rev-1",
			actor: PEDRO,
			files: rhythmFiles(rhythm({ bars: 4 })),
			blocks: RHYTHM_BLOCKS,
			reason: "Four bars feel better",
		});

		assert.equal(edited.status, "accepted");
		assert.equal(edited.acceptedRevision, "rev-2");
		assert.deepEqual(edited.creator, { kind: "agent", ref: "session-1" });
		assert.deepEqual(edited.revisions[1]?.creator, { kind: "human", ref: "person-pedro" });
		assert.equal(edited.revisions[0]?.state, "superseded");
		assert.equal(edited.origin.request, ORIGIN.request);
	});

	it("keeps dropped material on disk, out of normal listing, and refuses to revise it", async () => {
		await propose();
		const dropped = await studies.dropStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO });

		assert.equal(dropped.status, "dropped");
		assert.equal(dropped.revisions[0]?.state, "dropped");
		assert.ok((await readdir(path.join(libraryDir, "studies/partido-alto"))).includes("rev-1"));
		assert.deepEqual((await studies.listStudies()).items, []);
		assert.equal((await studies.listStudies({ includeDropped: true })).items.length, 1);

		await assert.rejects(
			studies.reviseStudy({
				id: "partido-alto",
				expectedAcceptedRevision: null,
				agentRef: "session-1",
				reason: "again",
				files: rhythmFiles(),
				blocks: RHYTHM_BLOCKS,
			}),
			StudyStateError,
		);
	});

	it("drops only a pending revision when the item already has accepted material", async () => {
		await propose();
		await studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO });

		await studies.reviseStudy({
			id: "partido-alto",
			expectedAcceptedRevision: "rev-1",
			agentRef: "session-1",
			reason: "faster",
			files: rhythmFiles(rhythm({ bpmRange: { min: 70, max: 80 } })),
			blocks: RHYTHM_BLOCKS,
		});

		const item = await studies.dropStudy({ id: "partido-alto", expectedRevision: "rev-2", actor: PEDRO });
		assert.equal(item.status, "accepted");
		assert.equal(item.acceptedRevision, "rev-1");
		assert.equal(item.pendingRevision, undefined);
		assert.equal(item.revisions[1]?.state, "dropped");
	});

	it("validates payloads with the entity parsers and the block schema", async () => {
		const base = { kind: "rhythm" as const, title: "Bad", origin: ORIGIN, agentRef: "s" };

		await assert.rejects(
			studies.proposeStudy({
				...base,
				files: [{ name: "rhythm-pattern.json", content: JSON.stringify({ ...rhythm(), bars: 0 }) }],
				blocks: [{ type: "rhythm-grid", file: "rhythm-pattern.json" }],
			}),
			StudyValidationError,
		);

		await assert.rejects(
			studies.proposeStudy({ ...base, files: rhythmFiles(), blocks: [{ type: "score", file: "missing.alphatex" }] }),
			StudyValidationError,
		);

		await assert.rejects(
			studies.proposeStudy({ ...base, files: rhythmFiles(), blocks: [{ type: "score", file: "notes.md" }] }),
			StudyValidationError,
		);

		const heldSkill: Skill = {
			id: "s1",
			title: "Thumb independence",
			domain: "guitar",
			status: "held",
			prerequisites: [],
			evidence: [{ id: "e", date: NOW, kind: "check", summary: "claimed" }],
			terms: {},
			createdAt: NOW,
			updatedAt: NOW,
		};

		await assert.rejects(
			studies.proposeStudy({
				kind: "skill-path",
				title: "Path",
				origin: ORIGIN,
				agentRef: "s",
				files: [{ name: "skill-path.json", content: JSON.stringify({ skills: [heldSkill] }) }],
				blocks: [{ type: "check", file: "skill-path.json" }],
			}),
			/mastery evidence/,
		);

		assert.deepEqual((await studies.listStudies({ includeDropped: true })).items, []);

		const withControls = await studies.proposeStudy({
			...base,
			title: "Ladder",
			files: rhythmFiles(),
			blocks: [...RHYTHM_BLOCKS, { type: "practice-controls", controls: ["tempo-ladder"] }],
		});

		assert.equal(withControls.status, "proposed");
	});

	it("never lets study writes reach composition paths", async () => {
		const library = new TomLibraryStore(libraryDir);

		const composition: Composition = {
			id: "brisa",
			title: "Brisa",
			intention: "Quiet",
			instrumentIds: [],
			key: "F",
			meter: "2/4",
			bpm: 100,
			originalVersion: {
				version: 1,
				createdAt: NOW,
				authorship: { author: "human", source: "human-written" },
				lyrics: "Sol descendo devagar",
				lyricsFile: "lyrics-v1.md",
			},
			versions: [],
			takes: [],
			mixBounces: [],
			studyQuestions: [],
			createdAt: NOW,
			updatedAt: NOW,
		};

		await library.saveComposition(composition);
		const compositionsDir = path.join(libraryDir, "compositions");
		const before = await treeHash(compositionsDir);
		const base = { kind: "explanation" as const, title: "Why", origin: ORIGIN, agentRef: "s" };
		const explanation = [{ name: "explanation.md", content: "Why the thumb leads.\n" }];
		const textBlock: RenderBlock[] = [{ type: "text", file: "explanation.md" }];

		await assert.rejects(
			studies.proposeStudy({ ...base, id: "../compositions/brisa", files: explanation, blocks: textBlock }),
			PathSafetyError,
		);

		await assert.rejects(
			studies.proposeStudy({
				...base,
				files: [...explanation, { name: "../../compositions/brisa/lyrics-v1.md", content: "new words" }],
				blocks: textBlock,
			}),
			StudyValidationError,
		);

		await assert.rejects(
			studies.proposeStudy({
				...base,
				files: [...explanation, { name: "lyrics-v2.json", content: JSON.stringify({ compositionId: "brisa" }) }],
				blocks: textBlock,
			}),
			/composition/,
		);

		await assert.rejects(
			studies.proposeStudy({
				...base,
				files: explanation,
				blocks: [{ type: "link", entity: { collection: "compositions" as never, id: "brisa" } }],
			}),
			StudyValidationError,
		);

		await mkdir(path.join(libraryDir, "studies"), { recursive: true });
		await symlink(path.join(compositionsDir, "brisa"), path.join(libraryDir, "studies", "brisa"));

		await assert.rejects(
			studies.proposeStudy({ ...base, id: "brisa", files: explanation, blocks: textBlock }),
			PathSafetyError,
		);

		await rm(path.join(libraryDir, "studies", "brisa"));

		await symlink(compositionsDir, path.join(libraryDir, "studies-target"));
		await rm(path.join(libraryDir, "studies"), { recursive: true });
		await symlink(path.join(libraryDir, "studies-target"), path.join(libraryDir, "studies"));

		await assert.rejects(
			studies.proposeStudy({ ...base, id: "brisa", files: explanation, blocks: textBlock }),
			PathSafetyError,
		);

		assert.equal(await treeHash(compositionsDir), before);
		assert.equal((await library.getComposition("brisa"))?.originalVersion.lyrics, "Sol descendo devagar");
	});

	it("attributes external file edits on reload and never treats them as approval", async () => {
		await propose();
		await studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO });

		await studies.reviseStudy({
			id: "partido-alto",
			expectedAcceptedRevision: "rev-1",
			agentRef: "session-1",
			reason: "next",
			files: rhythmFiles(rhythm({ bars: 3 })),
			blocks: RHYTHM_BLOCKS,
		});

		await writeFile(path.join(libraryDir, "studies/partido-alto/rev-2/notes.md"), "Edited outside Tom.\n");

		await assert.rejects(
			studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-2", actor: PEDRO }),
			StudyConflictError,
		);

		await writeFile(path.join(libraryDir, "studies/partido-alto/rev-1/notes.md"), "Fixed by hand.\n");
		const result = await new StudyStore(libraryDir).reconcileExternalEdits();

		assert.deepEqual(
			result.revised.map((entry) => entry.revision),
			["rev-3", "rev-4"],
		);

		const item = await studies.getStudy("partido-alto");
		assert.ok(item !== undefined);
		assert.equal(item.acceptedRevision, "rev-3");
		assert.equal(item.pendingRevision, "rev-4");
		assert.deepEqual(item.revisions[2]?.creator, { kind: "human", ref: "external-edit" });
		assert.equal(item.revisions.find((rev) => rev.id === "rev-4")?.state, "proposed");

		await writeFile(path.join(libraryDir, "studies/partido-alto/rev-3/rhythm-pattern.json"), "{ broken");
		const broken = await studies.reconcileExternalEdits();
		assert.equal(broken.invalid.length, 1);
		assert.equal((await studies.getStudy("partido-alto"))?.acceptedRevision, "rev-3");
	});

	it("recovers from a half-written proposal without exposing it", async () => {
		await propose();
		await studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO });
		await mkdir(path.join(libraryDir, "studies/partido-alto/rev-2"), { recursive: true });
		await writeFile(path.join(libraryDir, "studies/partido-alto/rev-2/rhythm-pattern.json"), "{ half");
		await mkdir(path.join(libraryDir, "studies/orphan/rev-1"), { recursive: true });

		const listing = await studies.listStudies();

		assert.deepEqual(
			listing.items.map((item) => item.id),
			["partido-alto"],
		);

		assert.equal(listing.items[0]?.pendingRevision, undefined);

		const revised = await studies.reviseStudy({
			id: "partido-alto",
			expectedAcceptedRevision: "rev-1",
			agentRef: "session-1",
			reason: "retry",
			files: rhythmFiles(rhythm({ bars: 8 })),
			blocks: RHYTHM_BLOCKS,
		});

		assert.equal(revised.pendingRevision, "rev-2");
		const content = await studies.readRevision("partido-alto", "rev-2");
		assert.deepEqual(content.changedFiles, []);
		assert.match(content.files[0]?.content ?? "", /"bars": 8/);
	});

	it("serializes concurrent decisions so a stale one conflicts", async () => {
		await propose();

		const results = await Promise.allSettled([
			studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO }),
			studies.acceptStudy({ id: "partido-alto", expectedRevision: "rev-1", actor: PEDRO }),
		]);

		assert.deepEqual(
			results.map((result) => result.status),
			["fulfilled", "rejected"],
		);

		const [, second] = results;
		assert.ok(second.status === "rejected" && second.reason instanceof StudyConflictError);
	});
});

describe("topics", () => {
	let libraryDir = "";

	beforeEach(async () => {
		libraryDir = await mkdtemp(path.join(os.tmpdir(), "tom-topic-"));
	});

	afterEach(async () => {
		await rm(libraryDir, { recursive: true, force: true });
	});

	it("creates an empty topic, links items, checks revisions and keeps cited sources", async () => {
		const topics = new TopicStore(libraryDir);

		const topic = await topics.createTopic({
			title: "Partido alto on nylon guitar",
			request: "I want to play partido alto",
			instrumentIds: ["nylon"],
		});

		assert.equal(topic.id, "partido-alto-on-nylon-guitar");
		assert.deepEqual(topic.studyIds, []);

		const linked = await topics.addStudy(topic.id, "partido-alto");
		await topics.addStudy(topic.id, "partido-alto");
		assert.deepEqual((await topics.getTopic(topic.id))?.studyIds, ["partido-alto"]);

		await assert.rejects(topics.updateTopic(topic.id, topic.revision, { title: "Old" }), StudyConflictError);
		const renamed = await topics.updateTopic(topic.id, linked.revision, { title: "Partido alto" });
		assert.equal(renamed.title, "Partido alto");

		const [first] = await topics.addSources(topic.id, [
			{ url: "https://example.com/partido", note: "Pattern overview", accessedAt: NOW },
		]);

		const [again] = await topics.addSources(topic.id, [
			{ url: "https://example.com/partido", note: "dup", accessedAt: NOW },
		]);

		assert.equal(first?.id, "src-1");
		assert.equal(again?.id, "src-1");
		assert.equal((await new TopicStore(libraryDir).listSources(topic.id)).length, 1);

		await assert.rejects(
			topics.addSources(topic.id, [{ url: "file:///etc/passwd", note: "x", accessedAt: NOW }]),
			StudyValidationError,
		);
	});
});

describe("learner files", () => {
	let libraryDir = "";

	beforeEach(async () => {
		libraryDir = await mkdtemp(path.join(os.tmpdir(), "tom-learner-"));
	});

	afterEach(async () => {
		await rm(libraryDir, { recursive: true, force: true });
	});

	it("starts empty, saves profile and goals with revision checks", async () => {
		const learner = new LearnerStore(libraryDir);
		const profile = await learner.readProfile();
		assert.equal(profile.revision, 0);

		const saved = await learner.saveProfile(
			{ instruments: [{ instrumentId: "nylon", comfortableRange: "E2-B5" }], availableTime: "30 min a day" },
			0,
			"person-pedro",
		);

		assert.equal(saved.revision, 1);
		await assert.rejects(learner.saveProfile({ instruments: [] }, 0, "person-pedro"), StudyConflictError);

		await learner.saveGoals(
			[{ id: "g1", text: "Play partido alto at 70 BPM", status: "active", priority: "high", createdAt: NOW }],
			0,
			"person-pedro",
		);

		assert.equal((await new LearnerStore(libraryDir).readGoals()).goals[0]?.text, "Play partido alto at 70 BPM");
	});

	it("appends probe results and records a person's override beside the original grade", async () => {
		const learner = new LearnerStore(libraryDir);

		await assert.rejects(
			learner.appendProbeResult({
				studyId: "probe-1",
				revisionId: "rev-1",
				question: "Explain the thumb",
				response: "It anchors",
				date: NOW,
				evaluation: { grader: "agent", passed: true },
			}),
			StudyValidationError,
		);

		const result = await learner.appendProbeResult({
			studyId: "probe-1",
			revisionId: "rev-1",
			question: "Explain the thumb",
			response: "It anchors the pulse",
			date: NOW,
			evaluation: { grader: "agent", passed: false, reasoning: "Missed the syncopation" },
		});

		await learner.overrideProbeGrade(result.id, { grader: "person", passed: true }, "person-pedro");

		const listed = (await new LearnerStore(libraryDir).listProbeResults()).at(0);
		assert.equal(listed?.evaluation.passed, false);
		assert.equal(listed.override?.evaluation.passed, true);
		assert.equal(listed.override.by, "person-pedro");
		assert.ok((await readdir(path.join(libraryDir, "learner/probes"))).includes("2026-05.jsonl"));
	});

	it("refuses a held skill without recorded evidence", async () => {
		const learner = new LearnerStore(libraryDir);

		const skill: Skill = {
			id: "s1",
			title: "Thumb independence",
			domain: "guitar",
			status: "held",
			prerequisites: [],
			evidence: [],
			terms: {},
			createdAt: NOW,
			updatedAt: NOW,
		};

		await assert.rejects(learner.saveSkills([skill], 0), StudyValidationError);

		const saved = await learner.saveSkills(
			[{ ...skill, evidence: [{ id: "e1", date: NOW, kind: "check", summary: "Played clean at 60" }] }],
			0,
		);

		assert.equal(saved.revision, 1);
	});
});

describe("v1 catalog collections", () => {
	it("are gone from the library store", () => {
		for (const name of ["genres", "rhythm-patterns", "drills", "ear-drills", "motifs", "skills"]) {
			assert.equal((LIBRARY_COLLECTIONS as readonly string[]).includes(name), false);
		}

		const store = new TomLibraryStore(os.tmpdir()) as unknown as Record<string, unknown>;

		for (const method of ["saveGenre", "saveRhythmPattern", "saveDrill", "saveEarDrill", "saveMotif", "saveSkill"]) {
			assert.equal(store[method], undefined);
		}
	});
});

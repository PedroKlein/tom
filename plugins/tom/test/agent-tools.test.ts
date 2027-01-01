import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Host,
	type JsonObject,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { MusicSessionKind, TomStudio } from "../contract.ts";
import { assertStudyIntent } from "../src/agent/study-guard.ts";
import { TomChatStore } from "../src/chat/store.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { HumanAuthorshipError, type RhythmPattern } from "../src/domain/index.ts";
import { LearnerStore, type StudyItem, StudyStore, TopicStore } from "../src/library/index.ts";
import { STUDY_TOOL_NAMES } from "../src/session/entries.ts";
import { TomLibraryStore } from "../src/store/index.ts";

type StudioCtx = Parameters<Parameters<Host<PiRoamPrincipal>["root"]>[0]>[0];
type StudioRef = Awaited<ReturnType<typeof _studioOf>>;

async function _studioOf(ctx: StudioCtx) {
	return ctx.get(TomStudio, {});
}

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const MENTIONS_PLUGIN = fileURLToPath(
	new URL("../../../node_modules/@earendil-works/pi-roam/plugins/mentions/", import.meta.url),
);

const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];
const NOW = "2026-05-01T10:00:00.000Z";

function rhythm(bpmMax: number): RhythmPattern {
	return {
		id: "partido-alto",
		name: "Partido alto",
		meter: "2/4",
		subdivision: "sixteenth",
		bars: 2,
		bpmRange: { min: 56, max: bpmMax },
		lanes: [{ id: "thumb", label: "Thumb", role: "bass", steps: [2, 0, 0, 1, 0, 0, 1, 0] }],
		genreIds: ["samba"],
		createdAt: NOW,
		updatedAt: NOW,
	};
}

function rhythmProposal(bpmMax: number) {
	return {
		files: [
			{ name: "rhythm-pattern.json", content: JSON.stringify(rhythm(bpmMax)) },
			{ name: "notes.md", content: "Keep the thumb on the downbeats; the fingers answer on the e and a.\n" },
		],
		blocks: [
			{ type: "rhythm-grid", file: "rhythm-pattern.json" },
			{ type: "text", file: "notes.md" },
		],
	};
}

describe("study guard", () => {
	const compositionTitles = ["Brisa da Tarde", "brisa-da-tarde"];

	const check = (text: string): void => {
		assertStudyIntent({ texts: [{ field: "request", text }], compositionTitles });
	};

	it("allows study requests, including harmony exercises", () => {
		for (const text of [
			"Partido alto on nylon guitar, 15 minutes a day",
			"Propose a harmony exercise on ii-V-I voice leading",
			"Explain why the tritone substitution works",
			"I got curious about modal interchange while writing; teach me the concept in general",
			"Help me practise the chords for my songs in the repertoire",
			"Quero aprender os acordes da minha música favorita, Garota de Ipanema",
		]) {
			assert.doesNotThrow(() => {
				check(text);
			}, text);
		}
	});

	it("refuses composition-like requests and asks for clarification when unclear", () => {
		for (const text of [
			"Write a new verse for Brisa da Tarde",
			"Continue the bridge of my song",
			"Suggest a better melody for my composition's chorus",
			"Reharmonize the A section of Brisa da Tarde as an exercise",
			"Escreva uma letra nova para minha música",
			"Make me an AI composition",
			"Explain the chords of my composition's chorus",
		]) {
			assert.throws(
				() => {
					check(text);
				},
				HumanAuthorshipError,
				text,
			);
		}
	});
});

describe("Tom agent tools in a Music Session", () => {
	let server: TestServer;
	let h: TestHarness;
	let libraryDir = "";
	let tempRoot = "";
	let person: Extract<PiRoamPrincipal, { kind: "person" }>;

	const studio = async (as: "person" | "agent", call: (ref: StudioRef, ctx: StudioCtx) => Promise<unknown>) => {
		const host = as === "person" ? await server.client(person, context) : h.host;

		return host.root(async (ctx) => {
			const ref = await ctx.get(TomStudio, {});

			try {
				return await call(ref, ctx);
			} finally {
				ref.release();
			}
		}, context);
	};

	async function callTool(name: string, args: JsonObject) {
		h.respond([
			fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done.")]),
			fauxAssistantMessage([fauxText("Noted.")]),
		]);

		await h.ask(`Call ${name}`, context);

		const result = h
			.results()
			.filter((entry) => entry.tool === name)
			.at(-1);

		assert.ok(result !== undefined, `no result for ${name}: ${JSON.stringify(h.results())}`);

		return result;
	}

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-agent-tools-")));
		libraryDir = join(tempRoot, "library");
		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir } }));

		const library = new TomLibraryStore(libraryDir);

		await library.saveInstrument({
			id: "nylon",
			name: "Nylon guitar",
			family: "guitar",
			bindings: {},
			defaultStageLayers: ["standard", "tab"],
			createdAt: NOW,
			updatedAt: NOW,
		});

		await library.saveComposition({
			id: "brisa-da-tarde",
			title: "Brisa da Tarde",
			intention: "Quiet afternoon",
			instrumentIds: ["nylon"],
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
		});

		server = await testServer({ plugins: [TOM_ROOT, TEST_MODEL_PROVIDER], bases: "installed" }, context);
		const me = await owner(server, context);
		person = { kind: "person", person: me.person, name: me.name };
		h = await testHarness(server, { plugins: [TOM_ROOT, MENTIONS_PLUGIN], settings: "agent thing" }, context);

		const thing = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});

			return (
				await makeThing(
					things,
					MusicSessionKind,
					{ workspace: h.workspace, name: "Tom", input: {}, by: { kind: "person", person: me.person } },
					ctx,
				)
			).thing;
		}, context);

		await h.held(thing, () => true, context);
	});

	after(async () => {
		await h.close(context);
		await server.close(context);
		await rm(tempRoot, { recursive: true, force: true });

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}
	});

	it("shows hidden format examples without writing them to the library", async () => {
		const result = await callTool(STUDY_TOOL_NAMES.formatExamples, { kind: "rhythm" });

		assert.equal(result.isError, false, result.text);
		assert.match(result.text, /rhythm-pattern\.json/);
		assert.deepEqual(await readdir(libraryDir).then((names) => names.includes("studies")), false);
	});

	it("reads the person's context, makes a topic and proposes a study item with a card in the chat", async () => {
		const read = await callTool(STUDY_TOOL_NAMES.readContext, {});
		assert.equal(read.isError, false, read.text);
		assert.match(read.text, /Nylon guitar/);
		assert.doesNotMatch(read.text, /Sol descendo devagar/);

		const topic = await callTool(STUDY_TOOL_NAMES.createTopic, {
			title: "Partido alto on nylon guitar",
			request: "I want to play partido alto",
			instrumentIds: ["nylon"],
		});

		assert.equal(topic.isError, false, topic.text);

		const proposed = await callTool(STUDY_TOOL_NAMES.proposeStudy, {
			topicId: "partido-alto-on-nylon-guitar",
			kind: "rhythm",
			title: "Partido alto thumb pattern",
			request: "I want to play partido alto",
			...rhythmProposal(72),
			newSources: [{ url: "https://example.com/partido-alto", note: "Pattern overview", accessedAt: NOW }],
		});

		assert.equal(proposed.isError, false, proposed.text);
		assert.match(proposed.text, /"cardPlaced":true/);

		const item = await new StudyStore(libraryDir).getStudy("partido-alto-thumb-pattern");
		assert.equal(item?.status, "proposed");
		assert.deepEqual(item.creator, { kind: "agent", ref: h.session });
		assert.deepEqual(item.revisions[0]?.sourceIds, ["src-1"]);

		assert.deepEqual((await new TopicStore(libraryDir).getTopic("partido-alto-on-nylon-guitar"))?.studyIds, [
			"partido-alto-thumb-pattern",
		]);
	});

	it("does not let the agent accept its own proposal", async () => {
		const noTool = await callTool("tom_accept_study", {
			id: "partido-alto-thumb-pattern",
			expectedRevision: "rev-1",
		});

		assert.equal(noTool.isError, true);

		await assert.rejects(
			studio("agent", async (ref, ctx) =>
				ref.acceptStudy({ id: "partido-alto-thumb-pattern", expectedRevision: "rev-1" }, ctx),
			),
			/only a person/,
		);

		assert.equal((await new StudyStore(libraryDir).getStudy("partido-alto-thumb-pattern"))?.status, "proposed");

		const accepted = (await studio("person", async (ref, ctx) =>
			ref.acceptStudy({ id: "partido-alto-thumb-pattern", expectedRevision: "rev-1" }, ctx),
		)) as StudyItem;

		assert.equal(accepted.status, "accepted");
		assert.equal(accepted.revisions[0]?.decision?.by, person.person);
	});

	it("updates an accepted item as a pending revision with a diff and keeps the accepted one", async () => {
		const stale = await callTool(STUDY_TOOL_NAMES.updateStudy, {
			id: "partido-alto-thumb-pattern",
			expectedAcceptedRevision: null,
			reason: "Clean at 60 BPM",
			uncertainty: "Based on one report.",
			...rhythmProposal(64),
		});

		assert.equal(stale.isError, true);

		const updated = await callTool(STUDY_TOOL_NAMES.updateStudy, {
			id: "partido-alto-thumb-pattern",
			expectedAcceptedRevision: "rev-1",
			reason: "Clean at 60 BPM",
			uncertainty: "Based on one report.",
			...rhythmProposal(64),
		});

		assert.equal(updated.isError, false, updated.text);
		assert.match(updated.text, /"revision":"rev-2"/);
		assert.match(updated.text, /\\"max\\": ?64|"max":64/);

		const item = await new StudyStore(libraryDir).getStudy("partido-alto-thumb-pattern");
		assert.equal(item?.acceptedRevision, "rev-1");
		assert.equal(item.pendingRevision, "rev-2");

		const dropped = (await studio("person", async (ref, ctx) =>
			ref.dropStudy({ id: "partido-alto-thumb-pattern", expectedRevision: "rev-2" }, ctx),
		)) as StudyItem;

		assert.equal(dropped.status, "accepted");
	});

	it("refuses composition-like proposals and writes nothing", async () => {
		const lyricsBefore = await readFile(join(libraryDir, "compositions/brisa-da-tarde/lyrics-v1.md"), "utf8");

		for (const request of ["Write a new verse for Brisa da Tarde", "Continue the bridge of my song"]) {
			const refused = await callTool(STUDY_TOOL_NAMES.proposeStudy, {
				topicId: "partido-alto-on-nylon-guitar",
				kind: "explanation",
				title: "Next verse",
				request,
				uncertainty: "none",
				files: [{ name: "explanation.md", content: "A study note.\n" }],
				blocks: [{ type: "text", file: "explanation.md" }],
			});

			assert.equal(refused.isError, true, request);
			assert.match(refused.text, /composition/i);
		}

		const topic = await callTool(STUDY_TOOL_NAMES.createTopic, {
			title: "Finish Brisa da Tarde",
			request: "Write the chorus of Brisa da Tarde",
		});

		assert.equal(topic.isError, true);

		const listing = await new StudyStore(libraryDir).listStudies({ includeDropped: true });

		assert.deepEqual(
			listing.items.map((item) => item.id),
			["partido-alto-thumb-pattern"],
		);

		assert.equal(await readFile(join(libraryDir, "compositions/brisa-da-tarde/lyrics-v1.md"), "utf8"), lyricsBefore);
	});

	it("records only practice the person reported, once per run, and never grants Held", async () => {
		const base = {
			runId: "run-2026-05-01-a",
			instrumentId: "nylon",
			startedAt: NOW,
			durationMin: 15,
			studyId: "partido-alto-thumb-pattern",
			revisionId: "rev-1",
			cleanBpms: [56, 60],
			failedBpms: [64],
		};

		const measured = await callTool(STUDY_TOOL_NAMES.recordPractice, { ...base, source: "measured" });
		assert.equal(measured.isError, true);

		const first = await callTool(STUDY_TOOL_NAMES.recordPractice, { ...base, source: "human-reported" });
		assert.equal(first.isError, false, first.text);
		assert.match(first.text, /"duplicate":false/);

		const again = await callTool(STUDY_TOOL_NAMES.recordPractice, { ...base, source: "human-reported" });
		assert.match(again.text, /"duplicate":true/);

		const logs = await new TomLibraryStore(libraryDir).listPracticeLogs();
		assert.equal(logs.length, 1);
		assert.equal(logs[0]?.source, "human-reported");
		assert.deepEqual(logs[0].blocks[0]?.failedBpms, [64]);
		assert.equal((await new LearnerStore(libraryDir).readSkills()).skills.length, 0);
	});

	it("proposes a goal change that applies only when the person accepts it", async () => {
		const proposed = await callTool(STUDY_TOOL_NAMES.proposeLearnerUpdate, {
			goals: [{ id: "g1", text: "Partido alto at 70 BPM", status: "active", priority: "high", createdAt: NOW }],
			expectedRevision: 0,
			reason: "You asked to play partido alto with friends",
		});

		assert.equal(proposed.isError, false, proposed.text);
		assert.equal((await new LearnerStore(libraryDir).readGoals()).goals.length, 0);

		const [update] = await new LearnerStore(libraryDir).listUpdates();
		assert.ok(update !== undefined);

		await assert.rejects(
			studio("agent", async (ref, ctx) => ref.decideLearnerUpdate({ id: update.id, action: "accept" }, ctx)),
			/only a person/,
		);

		await studio("person", async (ref, ctx) => ref.decideLearnerUpdate({ id: update.id, action: "accept" }, ctx));
		assert.equal((await new LearnerStore(libraryDir).readGoals()).goals[0]?.text, "Partido alto at 70 BPM");

		const second = await callTool(STUDY_TOOL_NAMES.proposeLearnerUpdate, {
			goals: [{ id: "g2", text: "Read samba charts", status: "active", priority: "normal", createdAt: NOW }],
			expectedRevision: 1,
			reason: "You mentioned reading charts at rehearsal",
		});

		assert.equal(second.isError, false, second.text);
		const next = (await new LearnerStore(libraryDir).listUpdates()).find((entry) => entry.state === "proposed");
		assert.ok(next !== undefined);
		await studio("person", async (ref, ctx) => ref.decideLearnerUpdate({ id: next.id, action: "accept" }, ctx));

		assert.deepEqual(
			(await new LearnerStore(libraryDir).readGoals()).goals.map((goal) => goal.id),
			["g1", "g2"],
		);
	});

	it("opens only accepted material on a fitting practice screen", async () => {
		const wrongRevision = await callTool(STUDY_TOOL_NAMES.openPractice, {
			studyId: "partido-alto-thumb-pattern",
			revision: "rev-2",
			instrumentId: "nylon",
			target: "rhythm-lab",
		});

		assert.equal(wrongRevision.isError, true);

		const wrongScreen = await callTool(STUDY_TOOL_NAMES.openPractice, {
			studyId: "partido-alto-thumb-pattern",
			revision: "rev-1",
			instrumentId: "nylon",
			target: "piano-stage",
		});

		assert.equal(wrongScreen.isError, true);

		const opened = await callTool(STUDY_TOOL_NAMES.openPractice, {
			studyId: "partido-alto-thumb-pattern",
			revision: "rev-1",
			instrumentId: "nylon",
			target: "rhythm-lab",
		});

		assert.equal(opened.isError, false, opened.text);
		assert.match(opened.text, /"cardPlaced":true/);
		assert.deepEqual(h.errors, []);
		assert.deepEqual(server.errors, []);
	});

	it("proposes an instrument the person accepts before practice is logged", async () => {
		const proposed = await callTool(STUDY_TOOL_NAMES.proposeLearnerUpdate, {
			instrument: { name: "Steel string guitar", family: "guitar", tuning: "EADGBE" },
			expectedRevision: 0,
			reason: "You said you also play steel string guitar",
		});

		assert.equal(proposed.isError, false, proposed.text);
		assert.equal(await new TomLibraryStore(libraryDir).getInstrument("steel-string-guitar"), undefined);

		const update = (await new LearnerStore(libraryDir).listUpdates()).find(
			(entry) => entry.change.target === "instrument",
		);

		assert.ok(update !== undefined);
		await studio("person", async (ref, ctx) => ref.decideLearnerUpdate({ id: update.id, action: "accept" }, ctx));
		assert.equal((await new TomLibraryStore(libraryDir).getInstrument("steel-string-guitar"))?.tuning, "EADGBE");
	});

	it("continues a home request in the topic's own session and stops home from proposing", async () => {
		await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);

			await (await ctx.get(TomChatStore, {})).keep(
				{ person: person.person, slot: "home", workspace: h.workspace, place: pi },
				ctx,
			);
		}, context);

		const created = await callTool(STUDY_TOOL_NAMES.createTopic, {
			title: "Choro on nylon guitar",
			request: "Teach me choro accompaniment",
			instrumentIds: ["nylon"],
		});

		assert.equal(created.isError, false, created.text);
		assert.match(created.text, /"continued":true/);
		const topic = await new TopicStore(libraryDir).getTopic("choro-on-nylon-guitar");
		assert.ok(topic?.sessionId !== undefined && topic.sessionId !== h.workspace);

		const refused = await callTool(STUDY_TOOL_NAMES.proposeStudy, {
			topicId: "choro-on-nylon-guitar",
			kind: "rhythm",
			title: "Choro groove",
			request: "Teach me choro accompaniment",
			...rhythmProposal(80),
			uncertainty: "One example only",
		});

		assert.equal(refused.isError, true);
		assert.match(refused.text, /continues in its own session/);

		const another = await callTool(STUDY_TOOL_NAMES.createTopic, {
			title: "Samba de roda on nylon guitar",
			request: "And samba de roda next",
			instrumentIds: ["nylon"],
		});

		assert.equal(another.isError, false, another.text);
		assert.match(another.text, /"continued":true/);
	});
});

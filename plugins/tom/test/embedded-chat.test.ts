import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { TomApp, TomChat } from "../contract.ts";
import { tomPlugin } from "../plugin.ts";
import { TomChatStore } from "../src/chat/store.ts";
import { TopicStore } from "../src/library/index.ts";
import { TopicContinuationEntry } from "../src/session/entries.ts";
import { ChordProgressionEntry } from "../src/session/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

async function openAs(server: TestServer, input: { readonly topic?: string }): Promise<WorkspaceId> {
	const me = await owner(server, context);
	const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

	return client.root(async (ctx) => {
		const chat = await ctx.get(TomChat, {});

		try {
			return await chat.open(input, ctx);
		} finally {
			chat.release();
		}
	}, context);
}

async function resetAs(server: TestServer, input: { readonly topic?: string }): Promise<WorkspaceId> {
	const me = await owner(server, context);
	const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

	return client.root(async (ctx) => {
		const chat = await ctx.get(TomChat, {});

		try {
			return await chat.reset(input, ctx);
		} finally {
			chat.release();
		}
	}, context);
}

async function archived(server: TestServer, workspace: WorkspaceId): Promise<boolean | undefined> {
	return server.host.root(async (ctx) => {
		const [state] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [workspace] }, ctx);

		return state?.archived;
	}, context);
}

async function filesOf(dir: string): Promise<Record<string, string>> {
	const entries = await readdir(dir, { recursive: true, withFileTypes: true });
	const files: Record<string, string> = {};

	for (const entry of entries.filter((item) => item.isFile())) {
		const path = join(entry.parentPath, entry.name);
		files[path] = await readFile(path, "utf8");
	}

	return files;
}

async function placeOf(server: TestServer, slot: string): Promise<WorkspaceId> {
	const me = await owner(server, context);

	return server.host.root(async (ctx) => {
		const kept = await (await ctx.get(TomChatStore, {})).workspaceOf({ person: me.person, slot }, ctx);
		assert.ok(kept !== null);

		return kept.place;
	}, context);
}

const previousLibrary = process.env["TOM_LIBRARY_DIR"];
let tempRoot = "";
let libraryDir = "";

before(async () => {
	tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-chat-")));
	libraryDir = join(tempRoot, "library");
	process.env["TOM_LIBRARY_DIR"] = libraryDir;

	const topics = new TopicStore(libraryDir);

	await topics.createTopic({
		id: "partido-alto",
		title: "Partido alto on nylon guitar",
		request: "Partido alto, please.",
	});

	await topics.createTopic({ id: "treble-clef", title: "Treble clef reading", request: "Help me read treble clef." });
});

after(async () => {
	if (previousLibrary === undefined) {
		delete process.env["TOM_LIBRARY_DIR"];
	} else {
		process.env["TOM_LIBRARY_DIR"] = previousLibrary;
	}

	await rm(tempRoot, { recursive: true, force: true });
});

describe("Tom's chat sessions", () => {
	it("keeps one home and one session per topic, across a restart, and remakes an archived one", async () => {
		let server = await testServer({ plugins: [ROOT] }, context);

		try {
			const home = await openAs(server, {});
			const topic = await openAs(server, { topic: "partido-alto" });
			const other = await openAs(server, { topic: "treble-clef" });

			assert.equal((await new TopicStore(libraryDir).getTopic("partido-alto"))?.sessionId, topic);
			await assert.rejects(openAs(server, { topic: "no-such-topic" }), /no topic/);

			assert.notEqual(home, topic);
			assert.notEqual(topic, other);
			assert.equal(await openAs(server, {}), home);
			assert.equal(await openAs(server, { topic: "partido-alto" }), topic);

			server = await server.restart(context);

			assert.equal(await openAs(server, {}), home);
			assert.equal(await openAs(server, { topic: "partido-alto" }), topic);

			const place = await placeOf(server, "home");
			const me = await owner(server, context);
			const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

			await client.root(async (ctx) => {
				const move = withTicks(await ctx.get(Workspace, { workspace: place }), "move");
				assert.ok(move !== undefined);
				await move.archiveWorkspace({ workspace: home, archived: true }, ctx);
				await move.removeWorkspace({ workspace: topic }, ctx);
			}, context);

			const newHome = await openAs(server, {});
			const newTopic = await openAs(server, { topic: "partido-alto" });

			assert.notEqual(newHome, home);
			assert.notEqual(newTopic, topic);
			assert.equal((await new TopicStore(libraryDir).getTopic("partido-alto"))?.sessionId, newTopic);
			assert.equal(await openAs(server, { topic: "treble-clef" }), other);
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);
		}
	});

	it("resets the home chat into a new session, archives the old one and leaves the library alone", async () => {
		const server = await testServer({ plugins: [ROOT] }, context);

		try {
			const home = await openAs(server, {});
			const topic = await openAs(server, { topic: "treble-clef" });
			const library = await filesOf(libraryDir);

			const fresh = await resetAs(server, {});

			assert.notEqual(fresh, home);
			assert.equal(await archived(server, home), true);
			assert.equal(await archived(server, fresh), false);
			assert.equal(await openAs(server, {}), fresh);
			assert.equal(await openAs(server, { topic: "treble-clef" }), topic);
			assert.deepEqual(await filesOf(libraryDir), library);

			const freshTopic = await resetAs(server, { topic: "treble-clef" });

			assert.notEqual(freshTopic, topic);
			assert.equal(await archived(server, topic), true);
			assert.equal(await openAs(server, { topic: "treble-clef" }), freshTopic);
			assert.equal((await new TopicStore(libraryDir).getTopic("treble-clef"))?.sessionId, freshTopic);
			assert.equal(await openAs(server, {}), fresh);
			await assert.rejects(resetAs(server, { topic: "no-such-topic" }), /no topic/);
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);
		}
	});
});

const PIPELINE = {
	jobId: "own-take",
	songTitle: "My own take",
	status: "done",
	steps: [{ id: "ffmpeg", label: "ffmpeg", status: "done" }],
	sectionScores: [],
	flaggedBarsCount: 0,
};

const CHAT = "[data-tom-chat-session]";
const EDITOR = `${CHAT} [contenteditable="true"]`;
const CARD = `${CHAT} [data-tom-cover-pipeline-card]`;
const text = (selector: string): string => `(document.querySelector('${selector}')?.textContent ?? '')`;

describe("Tom's chat embedded in tom.app", { skip: BROWSER_SKIP }, () => {
	let page: OpenedPage;

	before(async () => {
		page = await openPage({ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	});

	after(async () => {
		await page.close(context);
	});

	const sessionShown = async (): Promise<string> =>
		page.browser.evaluate<string>(`document.querySelector('${CHAT}').dataset.tomChatSession`);

	const chooseModel = async (): Promise<void> => {
		await page.browser.click(`${CHAT} [data-providers-model-trigger]`);
		await page.browser.click('[role="option"][data-providers-model="faux-1"]');
		await page.browser.wait(`${text(`${CHAT} [data-providers-model-trigger]`)}.includes("faux-1")`);
	};

	it("talks in the home session with Tom's cards inline, and keeps a topic's history apart", async () => {
		const by = page.as;
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

		await testModelProvider(
			page.server,
			{
				workspace: pi,
				by,
				script: [callAnswer("tom_cover_pipeline", PIPELINE), "Status shown."],
			},
			context,
		);

		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('${EDITOR}') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-nav-topic="treble-clef"]') !== null`);

		assert.equal(
			await page.browser.evaluate<boolean>(`document.querySelector('[data-tom-home-empty="true"]') === null`),
			true,
		);

		await page.browser.wait(`document.querySelector('[data-name="Today side pane"]') !== null`);

		const home = await sessionShown();

		await chooseModel();
		await page.browser.type(EDITOR, "Show my take's analysis status.");
		await page.browser.enter();
		await page.browser.wait(`${text(CHAT)}.includes('Status shown.')`);
		await page.browser.wait(`document.querySelector('${CARD}[data-tom-cover-pipeline-card="own-take"]') !== null`);
		await page.browser.wait(`document.querySelector('${CHAT} [data-tom-record-riff="true"]') !== null`);

		await page.server.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session: home as SessionId });

			await control.send(
				{
					text: "Chord card for the person's own changes",
					author: { kind: "plugin", plugin: tomPlugin.name, name: "Tom" },
					entry: {
						kind: ChordProgressionEntry.kind,
						data: { id: "own-changes", title: "My own changes", chords: [{ symbol: "Dm7" }, { symbol: "G7" }] },
					},
					requestId: "tom-chat-chord-entry",
				},
				ctx,
			);
		}, context);

		await page.browser.wait(`document.querySelector('${CHAT} [data-tom-chord-card="own-changes"]') !== null`);
		await page.browser.screenshot("/tmp/pi-roam-shots/tom-chat-home.png");

		await page.browser.click('[data-tom-nav-topic="partido-alto"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-view="topic-study"][data-tom-topic="partido-alto"]') !== null`,
		);

		await page.browser.click('[data-tom-ask-topic="partido-alto"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="topic"] ${CHAT}') !== null`);
		await page.browser.wait(`document.querySelector('${EDITOR}') !== null`);

		const topic = await sessionShown();

		assert.notEqual(topic, home);
		assert.equal(await page.browser.evaluate<number>(`document.querySelectorAll('${CARD}').length`), 0);
		assert.equal(await page.browser.evaluate<boolean>(`${text(CHAT)}.includes('Show my take')`), false);

		assert.ok(
			(await page.browser.evaluate<string>(text('[data-tom-chat-header="true"]'))).includes(
				"Partido alto on nylon guitar",
			),
		);

		await chooseModel();
		await page.browser.type(EDITOR, "Same for this topic.");
		await page.browser.enter();
		await page.browser.wait(`${text(CHAT)}.includes('Status shown.')`);
		await page.browser.wait(`document.querySelector('${CARD}') !== null`);
		await page.browser.screenshot("/tmp/pi-roam-shots/tom-chat-topic.png");

		await page.browser.click('[data-tom-nav="home"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="home"] ${CHAT}') !== null`);
		assert.equal(await sessionShown(), home);
		await page.browser.wait(`${text(CHAT)}.includes('Status shown.')`);
		assert.equal(await page.browser.evaluate<boolean>(`${text(CHAT)}.includes('Same for this topic.')`), false);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	const place = async (session: string, entry: { kind: string; data: unknown }, requestId: string): Promise<void> => {
		await page.server.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session: session as SessionId });

			await control.send(
				{ text: "Tom card", author: { kind: "plugin", plugin: tomPlugin.name, name: "Tom" }, entry, requestId },
				ctx,
			);
		}, context);
	};

	it("starts a new home chat after a confirm, archives the old one and keeps the library", async () => {
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-view="home"] ${EDITOR}') !== null`);

		const home = await sessionShown();
		const library = await filesOf(libraryDir);

		await place(
			home,
			{
				kind: ChordProgressionEntry.kind,
				data: { id: "before-reset", title: "Before reset", chords: [{ symbol: "A7" }] },
			},
			"tom-chat-before-reset",
		);

		await page.browser.wait(`document.querySelector('${CHAT} [data-tom-chord-card="before-reset"]') !== null`);

		await page.browser.click("[data-tom-chat-reset]");

		await page.browser.wait(
			`document.querySelector('[data-tom-chat-reset-confirm] [data-things-confirm-go]') !== null`,
		);

		await page.browser.screenshot("/tmp/pi-roam-shots/tom-chat-reset-confirm.png");
		await page.browser.click("[data-tom-chat-reset-confirm] [data-things-confirm-go]");

		await page.browser.wait(
			`document.querySelector('${CHAT}')?.dataset.tomChatSession !== ${JSON.stringify(home)} && document.querySelector('${EDITOR}') !== null`,
		);

		const fresh = await sessionShown();

		assert.notEqual(fresh, home);

		assert.equal(
			await page.browser.evaluate<boolean>(
				`document.querySelector('[data-tom-chord-card="before-reset"]') === null`,
			),
			true,
		);

		assert.equal(await archived(page.server, home as WorkspaceId), true);
		assert.equal(await archived(page.server, fresh as WorkspaceId), false);
		assert.deepEqual(await filesOf(libraryDir), library);

		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-view="home"] ${CHAT}') !== null`);
		assert.equal(await sessionShown(), fresh);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("says a continued topic or a topic route isn't in the active library instead of hiding it", async () => {
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-view="home"] ${EDITOR}') !== null`);

		const home = await sessionShown();

		await place(
			home,
			{
				kind: TopicContinuationEntry.kind,
				data: { topicId: "samba-de-roda", title: "Samba de roda", sessionId: home },
			},
			"tom-chat-missing-topic",
		);

		await page.browser.wait(`document.querySelector('[data-tom-topic-continuation-missing]') !== null`);
		await page.browser.screenshot("/tmp/pi-roam-shots/tom-topic-card-missing.png");

		const card = await page.browser.text('[data-tom-topic-continuation="samba-de-roda"]');

		assert.match(card, /Samba de roda isn't in the library at /);
		assert.ok(card.includes(libraryDir));

		assert.equal(
			await page.browser.evaluate<boolean>(`document.querySelector('[data-tom-topic-continuation-open]') === null`),
			true,
		);

		await page.browser.click('[data-tom-nav-topic="partido-alto"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="topic-study"]') !== null`);

		const route = await page.browser.evaluate<string>("location.pathname + location.search");

		await page.open(route.replace("partido-alto", "samba-de-roda"));
		await page.browser.wait(`document.querySelector('[data-tom-topic-missing="samba-de-roda"]') !== null`);
		await page.browser.screenshot("/tmp/pi-roam-shots/tom-topic-missing.png");
		assert.match(await page.browser.text("[data-tom-topic-missing]"), /isn't in the library at /);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

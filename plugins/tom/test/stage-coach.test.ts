import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type JsonObject, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { MusicSessionKind, TomApp, TomChat, TomStage, TomStudio } from "../contract.ts";
import { TomChatStore } from "../src/chat/store.ts";
import { TopicStore } from "../src/library/index.ts";
import { COACH_TOOL_NAMES } from "../src/session/entries.ts";
import { findSection, loopTarget, StageCommandError } from "../src/stages/stage-control.ts";
import { seedLearnedSong } from "./song-media-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const MENTIONS_PLUGIN = fileURLToPath(
	new URL("../../../node_modules/@earendil-works/pi-roam/plugins/mentions/", import.meta.url),
);

const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

function restoreLibrary(): void {
	if (PREV_LIBRARY_DIR === undefined) {
		delete process.env["TOM_LIBRARY_DIR"];
	} else {
		process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
	}
}

async function chatAs(
	server: TestServer,
	call: "open" | "reset",
	input: { readonly topic?: string; readonly song?: string },
): Promise<WorkspaceId> {
	const me = await owner(server, context);
	const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

	return client.root(async (ctx) => {
		const chat = await ctx.get(TomChat, {});

		try {
			return await chat[call](input, ctx);
		} finally {
			chat.release();
		}
	}, context);
}

describe("Stage commands from the Coach", () => {
	const sections = [
		{ id: "verse", label: "Verse", startSec: 0, endSec: 10, startBar: 1, endBar: 4 },
		{ id: "chorus", label: "Chorus", startSec: 10, endSec: 20, startBar: 5, endBar: 8 },
		{ id: "chorus-2", label: "Chorus", startSec: 30, endSec: 40, startBar: 13, endBar: 16 },
	];

	it("finds a section by label (the one playing, else the next, else the first), else by id", () => {
		assert.equal(findSection(sections, "chorus-2", 0)?.id, "chorus-2");
		assert.equal(findSection(sections, "chorus", 35)?.id, "chorus-2");
		assert.equal(findSection(sections, "Chorus", 12)?.id, "chorus");
		assert.equal(findSection(sections, "chorus", 25)?.id, "chorus-2");
		assert.equal(findSection(sections, "CHORUS", 5)?.id, "chorus");
		assert.equal(findSection(sections, "Chorus", 45)?.id, "chorus");
		assert.equal(findSection(sections, "Bridge", 0), undefined);
	});

	it("loops bars only on a song with bar timing, and names the sections it knows", () => {
		const source = { title: "t", sourcePath: "p", sections, bpm: 60, syncPoints: [{ bar: 1, timeSec: 0 }] };

		assert.deepEqual(loopTarget(source, { op: "loop", startBar: 2, endBar: 3 }, 0), {
			label: "2–3",
			startBar: 2,
			endBar: 3,
			startSec: 4,
			endSec: 12,
		});

		assert.throws(() => loopTarget({ ...source, syncPoints: [] }, { op: "loop", startBar: 2 }, 0), StageCommandError);
		assert.throws(() => loopTarget(source, { op: "loop", section: "bridge" }, 0), /sections: verse \(Verse\)/);
	});
});

describe("A song's Coach session", () => {
	let server: TestServer;
	let tempRoot = "";

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-coach-")));
		const { libraryDir } = await seedLearnedSong(tempRoot, { score: true });

		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await new TopicStore(libraryDir).createTopic({ id: "bossa", title: "Bossa comping", request: "Bossa, please." });
		server = await testServer({ plugins: [ROOT] }, context);
	});

	after(async () => {
		await server.close(context);
		restoreLibrary();
		await rm(tempRoot, { recursive: true, force: true });
	});

	it("is one session per song, apart from home and topics, kept until New chat makes another", async () => {
		const home = await chatAs(server, "open", {});
		const topic = await chatAs(server, "open", { topic: "bossa" });
		const song = await chatAs(server, "open", { song: "learned" });
		const other = await chatAs(server, "open", { song: "escape" });

		assert.equal(new Set([home, topic, song, other]).size, 4);
		assert.equal(await chatAs(server, "open", { song: "learned" }), song);
		await assert.rejects(chatAs(server, "open", { song: "no-such-song" }), /no song/);
		await assert.rejects(chatAs(server, "open", { song: "learned", topic: "bossa" }), /not both/);

		const slot = await server.host.root(
			async (ctx) => (await ctx.get(TomChatStore, {})).sessionOf({ workspace: song }, ctx),
			context,
		);

		assert.equal(slot?.slot, "song:learned");

		const fresh = await chatAs(server, "reset", { song: "learned" });

		assert.notEqual(fresh, song);
		assert.equal(await chatAs(server, "open", { song: "learned" }), fresh);
		assert.equal(await chatAs(server, "open", {}), home);
		assert.equal(await chatAs(server, "open", { topic: "bossa" }), topic);
	});
});

describe("The Coach sees and drives the open Stage in Chromium", { skip: BROWSER_SKIP }, () => {
	let page: OpenedPage;
	let h: TestHarness;
	let tempRoot = "";
	let libraryDir = "";

	async function callTool(name: string, args: JsonObject) {
		h.respond([
			fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done.")]),
		]);

		await h.ask(`Call ${name}`, context);

		const result = h
			.results()
			.filter((entry) => entry.tool === name)
			.at(-1);

		assert.ok(result !== undefined, `no result for ${name}`);

		return result;
	}

	const css = (selector: string, test: string): string =>
		`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el !== null && (${test}); })()`;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-coach-page-")));
		libraryDir = (await seedLearnedSong(tempRoot, { score: true })).libraryDir;
		process.env["TOM_LIBRARY_DIR"] = libraryDir;

		page = await openPage(
			{
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				as: owner,
				viewport: DESKTOP,
				ownServer: "the Coach's harness session is mapped to a song in this server's chat store",
			},
			context,
		);

		h = await testHarness(page.server, { plugins: [ROOT, MENTIONS_PLUGIN], settings: "agent thing" }, context);

		const thing = await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});

			return (
				await makeThing(
					things,
					MusicSessionKind,
					{ workspace: h.workspace, name: "Tom", input: {}, by: { kind: "person", person: page.as.person } },
					ctx,
				)
			).thing;
		}, context);

		await h.held(thing, () => true, context);
	});

	after(async () => {
		await h.close(context);
		await page.close(context);
		restoreLibrary();
		await rm(tempRoot, { recursive: true, force: true });
	});

	it("refuses Stage tools outside a song's Coach chat", async () => {
		const result = await callTool(COACH_TOOL_NAMES.loop, { section: "verse" });

		assert.equal(result.isError, true);
		assert.match(result.text, /isn't a song's Coach/);
		assert.equal(h.sections().get("tom_song"), undefined);
	});

	it("knows the song without a Stage open, and says a Stage tool can't act", async () => {
		const home = await chatAs(page.server, "open", {});

		await page.server.host.root(async (ctx) => {
			const store = await ctx.get(TomChatStore, {});
			const kept = await store.workspaceOf({ person: page.as.person, slot: "place" }, ctx);

			assert.ok(kept !== null && home !== h.workspace);

			await store.keep(
				{ person: page.as.person, slot: "song:learned", workspace: h.workspace, place: kept.workspace },
				ctx,
			);
		}, context);

		const result = await callTool(COACH_TOOL_NAMES.loop, { section: "verse" });

		assert.equal(result.isError, false, result.text);
		assert.match(result.text, /No Stage is open/);

		const song = h.sections().get("tom_song") ?? "";

		assert.match(song, /Coach for the song "Learned song" by Someone/);
		assert.match(song, /- verse · Verse · bars 2–4 · 0:02\.0–0:12\.0/);
		assert.match(song, /stems guitar, other \(demucs\)/);
		assert.match(song, /draft transcription .* 4 bars/);
		assert.match(h.sections().get("tom_stage") ?? "", /No Stage is open/);
	});

	it("moves the open Stage with each control tool and tells the agent what it shows", async () => {
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-nav="stage"]') !== null`);
		await page.browser.click('[data-tom-nav="stage"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-pick-song="learned"]') !== null`);
		await page.browser.click('[data-tom-stage-pick-song="learned"]');

		await page.browser.wait(
			css('[data-tom-stage-coach="learned"]', `el.dataset.tomStageSession === ${JSON.stringify(h.workspace)}`),
		);

		await page.browser.wait(
			`document.querySelector('[data-tom-media-kind="audio"][data-tom-media-loaded="true"]') !== null`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-coach-sees]') !== null`);

		const state = await callTool(COACH_TOOL_NAMES.stageState, {});

		assert.match(state.text, /Open now: Guitar Stage, media audio\./);
		assert.match(state.text, /Paused at 0:00\.0 of 0:12\.0, bar 1, section intro /);

		const looped = await callTool(COACH_TOOL_NAMES.loop, { section: "Verse" });

		assert.equal(looped.isError, false, looped.text);
		assert.match(looped.text, /Loop: Verse \(section verse\), bars 2–4, 0:02\.0–0:12\.0\./);

		assert.equal(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-loop-label]').textContent`),
			"Verse",
		);

		assert.equal(
			await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-transport-section="verse"]').getAttribute("aria-pressed")`,
			),
			"true",
		);

		const slower = await callTool(COACH_TOOL_NAMES.speed, { percent: 80 });

		assert.match(slower.text, /Speed: 80%/);

		assert.equal(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-speed-value]').textContent`),
			"80%",
		);

		const muted = await callTool(COACH_TOOL_NAMES.stem, { stem: "guitar", muted: true, gain: 60 });

		assert.match(muted.text, /guitar 60% muted/);

		assert.equal(
			await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-stem-mute="guitar"]').getAttribute("aria-pressed")`,
			),
			"true",
		);

		assert.equal(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-stem-pct="guitar"]').textContent`),
			"60%",
		);

		const missing = await callTool(COACH_TOOL_NAMES.stem, { stem: "vocals", muted: true });

		assert.equal(missing.isError, true);
		assert.match(missing.text, /no vocals stem; stems: guitar, other/);

		const sought = await callTool(COACH_TOOL_NAMES.seek, { bar: 3 });

		assert.match(sought.text, /at 0:06\.0 of 0:12\.0, bar 3, section verse/);
		await page.browser.wait(`document.querySelector('[data-tom-bar="3"]')?.dataset.active === "true"`);
		assert.match(h.sections().get("tom_stage") ?? "", /Paused at 0:06\.0 of 0:12\.0, bar 3, section verse/);

		const staffOnly = await callTool(COACH_TOOL_NAMES.scoreView, { standardStaff: true, tab: false });

		assert.match(staffOnly.text, /standard staff on, tab off/);

		assert.equal(
			await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-score-view="staff"]').getAttribute("aria-pressed")`,
			),
			"true",
		);

		const playing = await callTool(COACH_TOOL_NAMES.play, {});

		assert.match(playing.text, /Playing at/);
		await page.browser.wait(`document.querySelector('[data-tom-transport-play]').textContent === "Pause"`);

		const paused = await callTool(COACH_TOOL_NAMES.pause, {});

		assert.match(paused.text, /Paused at/);
		await page.browser.wait(`document.querySelector('[data-tom-transport-play]').textContent === "Play"`);

		const cleared = await callTool(COACH_TOOL_NAMES.clearLoop, {});

		assert.match(cleared.text, /Loop: off\./);

		assert.equal(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-loop-label]').textContent`),
			"Off",
		);

		await callTool(COACH_TOOL_NAMES.stageState, {});
		assert.match(h.sections().get("tom_stage") ?? "", /Open now: Guitar Stage/);

		assert.match(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-coach-sees]').textContent`),
			/Coach sees.*Guitar Stage.*80%.*guitar muted/,
		);
	});

	it("follows the Stage the person used last when the song is open in two tabs", async () => {
		const tab = async (activeAt: number | undefined): Promise<void> => {
			const client = await page.server.client(
				{ kind: "person", person: page.as.person, name: page.as.name },
				context,
			);

			await client.root(async (ctx) => {
				const stage = await ctx.get(TomStage, { session: h.workspace });

				try {
					await (activeAt === undefined
						? stage.leave({ page: "other-tab" }, ctx)
						: stage.report(
								{
									page: "other-tab",
									activeAt,
									state: {
										stage: "piano",
										media: "none",
										loaded: false,
										playing: false,
										timeSec: 0,
										durationSec: 0,
										loop: null,
										speedPercent: 100,
										transpose: 0,
										stems: [],
									},
								},
								ctx,
							));
				} finally {
					stage.release();
				}
			}, context);
		};

		await tab(1);
		assert.match((await callTool(COACH_TOOL_NAMES.stageState, {})).text, /Open now: Guitar Stage, media audio/);

		await tab(Date.now() + 60_000);
		assert.match((await callTool(COACH_TOOL_NAMES.stageState, {})).text, /didn't answer in time/);

		await tab(undefined);
		assert.match((await callTool(COACH_TOOL_NAMES.stageState, {})).text, /Open now: Guitar Stage/);
	});

	it("changes the draft score only when the person accepts the Coach's fix", async () => {
		const scorePath = join(libraryDir, "songs", "learned", "score.alphatex");
		const original = await readFile(scorePath, "utf8");

		const read = await callTool(COACH_TOOL_NAMES.readScore, {});

		assert.match(read.text, /\[bar 1\]|C4\.1 \| D4\.1/);

		const bad = await callTool(COACH_TOOL_NAMES.proposeScoreFix, {
			note: "Octave",
			edits: [{ old: "G9.1", new: "G4.1" }],
		});

		assert.equal(bad.isError, true);
		assert.match(bad.text, /isn't in the score/);

		const proposed = await callTool(COACH_TOOL_NAMES.proposeScoreFix, {
			note: "Bar 2 sounds an octave up in the recording.",
			edits: [{ old: "D4.1", new: "D5.1" }],
		});

		assert.equal(proposed.isError, false, proposed.text);
		assert.match(proposed.text, /"cardPlaced":true/);
		assert.equal(await readFile(scorePath, "utf8"), original);

		const fix = /"fix":"([^"]+)"/.exec(proposed.text)?.[1] ?? "";

		await assert.rejects(
			h.host.root(
				async (ctx) => (await ctx.get(TomStudio, {})).decideScoreFix({ songId: "learned", fix, accept: true }, ctx),
				context,
			),
			/only the person/,
		);

		assert.equal(await readFile(scorePath, "utf8"), original);

		await page.browser.wait(`document.querySelector('[data-tom-score-fix-accept]') !== null`);

		assert.match(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-score-fix-diff]').textContent`),
			/- .*D4\.1.*\+ .*D5\.1/s,
		);

		await page.browser.click("[data-tom-score-fix-accept]");
		await page.browser.wait(css("[data-tom-score-fix]", `el.dataset.tomScoreFixStatus === "accepted"`));
		assert.equal(await readFile(scorePath, "utf8"), original.replace("D4.1", "D5.1"));
		assert.deepEqual(page.server.errors, []);
	});
});

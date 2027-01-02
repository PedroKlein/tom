// The Coach's review of a learned draft: the person asks for it, the Coach looks at frames of the song's own video and
// proposes fixes (a tuning among them) that the person accepts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { MusicSessionKind, TomChat, TomStudio } from "../contract.ts";
import { TomChatStore } from "../src/chat/store.ts";
import { COACH_TOOL_NAMES } from "../src/session/entries.ts";
import { TomLibraryStore } from "../src/store/index.ts";
import { FFMPEG, FFMPEG_SKIP } from "./learn-fixture.ts";
import { seedLearnedSong } from "./song-media-fixture.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));
const TOM_AUDIO_ROOT = fileURLToPath(new URL("../../tom-audio/", import.meta.url));

const MENTIONS_PLUGIN = fileURLToPath(
	new URL("../../../node_modules/@earendil-works/pi-roam/plugins/mentions/", import.meta.url),
);

const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const UV_SKIP = (() => {
	try {
		execFileSync("uv", ["--version"], { stdio: "ignore" });

		return false;
	} catch {
		return "needs uv to run the alignment";
	}
})();

function video(path: string): void {
	execFileSync(FFMPEG ?? "ffmpeg", [
		"-v",
		"error",
		"-y",
		"-f",
		"lavfi",
		"-i",
		"testsrc=size=320x240:rate=10",
		"-t",
		"3",
		"-c:v",
		"mpeg4",
		path,
	]);
}

describe("The Coach's review of a learned draft", { skip: FFMPEG_SKIP }, () => {
	let server: TestServer;
	let h: TestHarness;
	let tempRoot = "";
	let libraryDir = "";
	let outside = "";
	let person = { kind: "person" as const, person: "" as never, name: "" };

	const asPerson = async <T>(fn: (studio: Awaited<ReturnType<typeof studioOf>>) => Promise<T>): Promise<T> => {
		const client = await server.client(person, context);

		return client.root(async (ctx) => fn(await studioOf(ctx)), context);
	};

	const studioOf = async (ctx: Parameters<Parameters<TestServer["host"]["root"]>[0]>[0]) => {
		const studio = await ctx.get(TomStudio, {});

		return {
			reviewDraft: async (songId: string, text: string) => studio.reviewDraft({ songId, text }, ctx),
			decide: async (songId: string, fix: string) => studio.decideScoreFix({ songId, fix, accept: true }, ctx),
			openChat: async (input: { song?: string }): Promise<WorkspaceId> =>
				(await ctx.get(TomChat, {})).open(input, ctx),
		};
	};

	const coachOf = async (song: string): Promise<void> => {
		await asPerson(async (studio) => studio.openChat({}));

		await server.host.root(async (ctx) => {
			const store = await ctx.get(TomChatStore, {});
			const place = await store.workspaceOf({ person: person.person, slot: "place" }, ctx);

			assert.ok(place !== null);

			await store.keep(
				{ person: person.person, slot: `song:${song}`, workspace: h.workspace, place: place.workspace },
				ctx,
			);
		}, context);
	};

	const frames = async (input: Parameters<TomStudioFrames>[0]) =>
		h.host.root(async (ctx) => (await ctx.get(TomStudio, {})).agentVideoFrames(input, ctx), context);

	type TomStudioFrames = (input: {
		readonly times: number[];
		readonly crop?: { x: number; y: number; w: number; h: number };
		readonly width?: number;
	}) => unknown;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-review-")));
		const seeded = await seedLearnedSong(tempRoot, { score: true, video: true });

		libraryDir = seeded.libraryDir;
		video(join(seeded.mediaDir, "source.mp4"));

		outside = join(tempRoot, "elsewhere.mp4");
		video(outside);

		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		server = await testServer({ plugins: [TOM_ROOT, TOM_AUDIO_ROOT, TEST_MODEL_PROVIDER] }, context);

		const me = await owner(server, context);

		person = { kind: "person", person: me.person as never, name: me.name };
		h = await testHarness(server, { plugins: [TOM_ROOT, MENTIONS_PLUGIN], settings: "agent thing" }, context);

		const thing = await server.host.root(
			async (ctx) =>
				(
					await makeThing(
						await ctx.get(Things, {}),
						MusicSessionKind,
						{ workspace: h.workspace, name: "Tom", input: {}, by: { kind: "person", person: me.person } },
						ctx,
					)
				).thing,
			context,
		);

		await h.held(thing, () => true, context);
		await h.harness(context);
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

	it("sends the person's request to the song's Coach as their own message", async () => {
		await coachOf("learned");

		const { session } = await asPerson(async (studio) => studio.reviewDraft("learned", "Review the draft, please."));

		assert.equal(session, h.workspace);

		const answered = async () =>
			server.host.root(
				async (ctx) => (await ctx.get(SessionControl, { session: h.session })).answer({ entries: 20 }, ctx),
				context,
			);

		let answer = await answered();

		for (let i = 0; i < 200 && answer.answers.length === 0; i += 1) {
			await new Promise((resolve) => {
				setTimeout(resolve, 50);
			});

			answer = await answered();
		}

		assert.deepEqual(answer.answers.at(-1)?.author, person);

		await assert.rejects(
			h.host.root(
				async (ctx) => (await ctx.get(TomStudio, {})).reviewDraft({ songId: "learned", text: "x" }, ctx),
				context,
			),
			/only a person/u,
		);
	});

	it("lets the Coach look at frames of the song's video", async () => {
		h.respond([
			fauxAssistantMessage([fauxToolCall(COACH_TOOL_NAMES.videoFrames, { times: [0.5, 2] })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage([fauxText("The second string looks tuned up.")]),
		]);

		await h.ask("Look at the intro", context);

		const looked = h.results().find((result) => result.tool === COACH_TOOL_NAMES.videoFrames);

		assert.ok(looked !== undefined);
		assert.equal(looked.isError, false, looked.text);
		assert.match(looked.text, /Frames of Learned song, at 0\.5, 2 s/u);
	});

	it("gives JPEG frames of the song's own video, cropped and scaled, and none past its end", async () => {
		const { frames: shot } = (await frames({ times: [1], crop: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, width: 200 })) as {
			frames: { timeSec: number; data: string; mimeType: string }[];
		};

		const jpeg = Buffer.from(shot[0]?.data ?? "", "base64");

		assert.equal(shot[0]?.mimeType, "image/jpeg");
		assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8]);
		await assert.rejects(frames({ times: [30] }), /no frame at 30\.00 s/u);
		await assert.rejects(frames({ times: [1], crop: { x: 0.8, y: 0, w: 0.5, h: 1 } }), /fit inside the frame/u);
	});

	it("refuses frames of a video outside the song's media folder", async () => {
		const library = new TomLibraryStore(libraryDir);
		const song = await library.getSong("learned");

		assert.ok(song?.media?.videoPath !== undefined);
		await library.saveSong({ ...song, media: { ...song.media, videoPath: outside } });

		try {
			await assert.rejects(frames({ times: [1] }), /inside this song's media folder/u);
		} finally {
			await library.saveSong(song);
		}
	});

	it("reads the draft a page of bars at a time", async () => {
		h.respond([
			fauxAssistantMessage([fauxToolCall(COACH_TOOL_NAMES.readScore, { fromBar: 2, toBar: 3 })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage([fauxText("Read.")]),
		]);

		await h.ask("Read bars 2 to 3", context);

		const read = h
			.results()
			.filter((result) => result.tool === COACH_TOOL_NAMES.readScore)
			.at(-1);

		assert.ok(read !== undefined);
		assert.doesNotMatch(read.text, /\[bar 1\]/u);
		assert.match(read.text, /\[bar 2\] D4\.1 \|.*\[bar 3\] E4\.1 \|/su);
		assert.doesNotMatch(read.text, /\[bar 4\]/u);
	});

	it("changes the song's tuning only when the person accepts the Coach's tuning fix", async () => {
		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall(COACH_TOOL_NAMES.proposeScoreFix, {
						note: "The B string rings an open C in the video.",
						tuning: "E4 C4 G3 D3 A2 E2",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Proposed.")]),
		]);

		await h.ask("Fix the tuning", context);

		const proposed = h
			.results()
			.filter((result) => result.tool === COACH_TOOL_NAMES.proposeScoreFix)
			.at(-1);

		assert.ok(proposed !== undefined);
		assert.equal(proposed.isError, false, proposed.text);

		const songFile = join(libraryDir, "songs", "learned", "song.json");
		const was = JSON.parse(await readFile(songFile, "utf8")) as { tuning?: string };

		assert.equal(was.tuning, undefined);

		const fix = /"fix":"([^"]+)"/u.exec(proposed.text)?.[1] ?? "";
		const decided = await asPerson(async (studio) => studio.decide("learned", fix));

		assert.deepEqual(decided.tuning, { from: "standard", to: "E4 C4 G3 D3 A2 E2" });

		const now = JSON.parse(await readFile(songFile, "utf8")) as {
			tuning?: string;
			media: { tuningUncertain?: boolean };
		};

		assert.equal(now.tuning, "E4 C4 G3 D3 A2 E2");
		assert.equal(now.media.tuningUncertain, undefined);
	});

	it(
		"proposes the person's tab aligned to the recording, and writes it, its bar times and tuning on accept",
		{ skip: UV_SKIP },
		async () => {
			const tab = String.raw`\title "Learned song" \tempo 80
\track "Guitar"
\staff {score tabs}
\tuning (E4 C4 G3 D3 A2 E2)
. 0.6.4 {ch "Em"} 2.5.4 0.3.4 0.2.4 | 3.5.4 {ch "C"} 2.4.4 0.3.4 1.2.4 | 0.6.4 {ch "Em"} 2.5.4 0.3.4 0.2.4 | 3.5.1 {ch "C"} |`;

			h.respond([
				fauxAssistantMessage(
					[
						fauxToolCall(COACH_TOOL_NAMES.proposeTab, {
							note: "Your tab, read from the screenshot.",
							format: "alphatex",
							content: tab,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Proposed.")]),
			]);

			await h.ask("Here is my tab", context);

			const proposed = h
				.results()
				.filter((result) => result.tool === COACH_TOOL_NAMES.proposeTab)
				.at(-1);

			assert.ok(proposed !== undefined);
			assert.equal(proposed.isError, false, proposed.text);

			const answer = JSON.parse(proposed.text) as {
				fix: string;
				cardPlaced: boolean;
				bars: number;
				tuning: string;
				chords: string[];
			};

			assert.equal(answer.cardPlaced, true);
			assert.equal(answer.bars, 4);
			assert.equal(answer.tuning, "E4 C4 G3 D3 A2 E2");
			assert.deepEqual(answer.chords, ["Em", "C"]);

			const scorePath = join(libraryDir, "songs", "learned", "score.alphatex");
			const draft = await readFile(scorePath, "utf8");

			await asPerson(async (studio) => studio.decide("learned", answer.fix));

			const song = JSON.parse(await readFile(join(libraryDir, "songs", "learned", "song.json"), "utf8")) as {
				tuning: string;
				score: { syncPoints: { bar: number; timeSec: number }[] };
			};

			assert.notEqual(await readFile(scorePath, "utf8"), draft);
			assert.match(await readFile(scorePath, "utf8"), /\\tuning \(E4 C4 G3 D3 A2 E2\)/u);
			assert.equal(song.tuning, "E4 C4 G3 D3 A2 E2");

			assert.deepEqual(
				song.score.syncPoints.map(({ bar }) => bar),
				[1, 2, 3, 4],
			);

			const times = song.score.syncPoints.map(({ timeSec }) => timeSec);

			assert.deepEqual(
				[...times].sort((a, b) => a - b),
				times,
			);
		},
	);

	it("says where a tab the Coach wrote is wrong, and proposes nothing", async () => {
		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall(COACH_TOOL_NAMES.proposeTab, {
						note: "Tab",
						format: "alphatex",
						content: "\\tuning (E4 . 0.6.4 |",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Sorry.")]),
		]);

		await h.ask("Here is my tab", context);

		const failed = h
			.results()
			.filter((result) => result.tool === COACH_TOOL_NAMES.proposeTab)
			.at(-1);

		assert.equal(failed?.isError, true);
		assert.match(failed.text, /nothing was proposed/u);
	});
});

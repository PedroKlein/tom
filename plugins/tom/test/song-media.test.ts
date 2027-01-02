import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { TomApp, TomStudio } from "../contract.ts";
import type { PracticeSource } from "../src/stages/practice-source.ts";
import { type LearnedLibrary, seedLearnedSong } from "./song-media-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

describe("Tom serves a learned song's own recording and stems, and nothing else", () => {
	let tempRoot = "";
	let seeded: LearnedLibrary;
	let server: TestServer;
	let origin = "";
	let token = "";
	let learned: PracticeSource;

	const read = async (path: string, headers: Record<string, string> = {}): Promise<Response> =>
		fetch(`${origin}/x/pedroklein.tom/media/${path}`, { headers: { authorization: `Bearer ${token}`, ...headers } });

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-song-media-")));
		seeded = await seedLearnedSong(tempRoot, { video: true, linkedStem: true });
		process.env["TOM_LIBRARY_DIR"] = seeded.libraryDir;
		server = await testServer({ plugins: [ROOT] }, context);
		origin = `http://127.0.0.1:${String(server.port)}`;

		const me = await owner(server, context);

		const signedIn = await server.host.root(async (ctx) => {
			const signIns = await ctx.get(SignIns, {});

			try {
				const issued = await signIns.issue(
					{
						person: me.person,
						name: me.name,
						provider: "test",
						subject: me.person,
						label: "song media test",
						kind: "browser",
					},
					ctx,
				);

				return { token: issued.token, principal: await signIns.verify(issued.token, ctx) };
			} finally {
				signIns.release();
			}
		}, context);

		assert.ok(signedIn.principal !== null);
		token = signedIn.token;
		const client = await server.client(signedIn.principal, context);

		learned = await client.root(async (ctx) => {
			const studio = await ctx.get(TomStudio, {});

			try {
				return JSON.parse(
					await studio.readPracticeSource({ songId: "learned", stage: "guitar" }, ctx),
				) as PracticeSource;
			} finally {
				studio.release();
			}
		}, context);
	});

	after(async () => {
		await server.close(context);

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}

		await rm(tempRoot, { recursive: true, force: true });
	});

	// The test client's sign-in is the test server's own, which issues no URL tokens: the page test plays through them.
	it("gives a learned song's Stage signed addresses for its mix, video and stems, and its target tempo", () => {
		assert.equal(learned.bpm, 70);
		assert.match(learned.audioUrl ?? "", /^\/x\/pedroklein\.tom\/media\/learned\/audio\?/u);
		assert.match(learned.videoUrl ?? "", /^\/x\/pedroklein\.tom\/media\/learned\/video\?/u);
		assert.deepEqual(Object.keys(learned.stemUrls ?? {}), ["bass", "guitar", "other"]);
	});

	it("serves the recording in ranges and the stems whole, typed for the player", async () => {
		const source = await readFile(join(seeded.mediaDir, "source.wav"));
		const ranged = await read("learned/audio", { range: "bytes=0-99" });

		assert.equal(ranged.status, 206);
		assert.equal(ranged.headers.get("content-type"), "audio/wav");
		assert.equal(ranged.headers.get("content-range"), `bytes 0-99/${String(source.length)}`);
		assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), source.subarray(0, 100));

		const guitar = await read("learned/guitar");

		assert.equal(guitar.status, 200);

		assert.deepEqual(
			Buffer.from(await guitar.arrayBuffer()),
			await readFile(join(seeded.mediaDir, "stems", "guitar.wav")),
		);

		const video = await read("learned/video");

		assert.equal(video.status, 200);
		assert.equal(video.headers.get("content-type"), "video/mp4");
		await video.arrayBuffer();
	});

	it("refuses a media path outside the song's media folders, through a link or a hand-edited song", async () => {
		const linked = await read("learned/bass");

		assert.equal(linked.status, 403);
		await linked.arrayBuffer();

		const outside = await read("escape/audio");

		assert.equal(outside.status, 403);
		await outside.arrayBuffer();
	});

	it("takes no path: a track the song lacks or a path in the address is not found", async () => {
		for (const path of ["learned/drums", "learned/..%2F..%2Fsecret.wav", "..%2Flearned/audio", "missing/audio"]) {
			const response = await read(path);

			assert.ok([400, 404].includes(response.status), `${path} answered ${String(response.status)}`);
			await response.arrayBuffer();
		}

		const ok = await read("learned/other");

		assert.equal(ok.status, 200);
		await ok.arrayBuffer();
	});

	it("lets only a signed-in person read", async () => {
		const bare = await fetch(`${origin}/x/pedroklein.tom/media/learned/audio`);

		assert.equal(bare.status, 401);
		await bare.arrayBuffer();
		assert.deepEqual(server.errors, []);
	});
});

describe("The Guitar Stage plays a learned song's recording and stems in Chromium", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-song-media-page-")));
		process.env["TOM_LIBRARY_DIR"] = (await seedLearnedSong(tempRoot)).libraryDir;
		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-nav="stage"]') !== null`);
	});

	after(async () => {
		await page.close(context);

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}

		await rm(tempRoot, { recursive: true, force: true });
	});

	it("loads the stems through the media route, plays them, mixes them and loops a section", async () => {
		await page.browser.click('[data-tom-nav="stage"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-pick-song="learned"]') !== null`);
		await page.browser.click('[data-tom-stage-pick-song="learned"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-media-kind="audio"][data-tom-media-loaded="true"]') !== null`,
		);

		const loadedFrom = await page.browser.evaluate<string[]>(
			`performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname).filter((path) => path.startsWith("/x/pedroklein.tom/media/")).sort()`,
		);

		assert.deepEqual(
			[...new Set(loadedFrom)],
			["/x/pedroklein.tom/media/learned/guitar", "/x/pedroklein.tom/media/learned/other"],
		);

		assert.equal(
			await page.browser.evaluate<boolean>(`document.querySelector('[data-tom-stem-mixer] fieldset').disabled`),
			false,
		);

		assert.match(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-view="stage"]').textContent`),
			/70 BPM/u,
		);

		await page.browser.click('[data-tom-transport-play="true"]');

		await page.browser.wait(`document.querySelector('[data-tom-stage-time]').textContent.startsWith("0:01 / 0:03")`);

		await page.browser.click('[data-tom-stem-mute="guitar"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-stem-mute="guitar"]').getAttribute("aria-pressed") === "true"`,
		);

		await page.browser.click('[data-tom-guitar-section="verse"]');
		await page.browser.wait(`document.querySelector('[data-tom-loop-label]').textContent === "Verse"`);

		assert.equal(
			await page.browser.evaluate<boolean>(`document.querySelector('[data-tom-transpose-inc]').disabled`),
			true,
		);

		await page.browser.click('[data-tom-transport-play="true"]');
	});

	it("shows a learned song's target tempo in the repertoire", async () => {
		await page.browser.click('[data-tom-nav="repertoire"]');

		await page.browser.wait(
			`[...document.querySelectorAll("tr")].some((row) => row.textContent.includes("Learned song") && row.textContent.includes("70 target"))`,
		);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

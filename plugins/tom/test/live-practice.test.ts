import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { TomApp, TomStudio } from "../contract.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { StudyStore } from "../src/library/index.ts";
import type { PracticeSource } from "../src/stages/practice-source.ts";
import { TomLibraryStore } from "../src/store/index.ts";
import { seedPractice } from "./study-space-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];
const STAMP = "2026-05-14T10:00:00.000Z";

describe("Tom live practice reads only accepted library material", () => {
	it("opens accepted study revisions and songs, lists accepted rhythm patterns and saves a human grid edit", async () => {
		const tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-live-practice-")));
		const libraryDir = join(tempRoot, "library");
		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await seedPractice(libraryDir);

		const library = new TomLibraryStore(libraryDir);
		const fileName = await library.saveSongScore("my-song", "alphatex", "\\tempo 80 . :4 0.6 2.5 2.4 1.3 |\n");

		await library.saveSong({
			id: "my-song",
			title: "My song",
			artist: "Me",
			instrumentIds: ["nylon-guitar"],
			genreIds: [],
			state: "practicing",
			key: "E",
			bpmCurrent: 70,
			bpmHistory: [],
			sections: [],
			focusClips: [],
			verifiedBars: [],
			score: { format: "alphatex", fileName, syncPoints: [] },
			createdAt: STAMP,
			updatedAt: STAMP,
		});

		const server = await testServer({ plugins: [ROOT] }, context);

		try {
			const me = await owner(server, context);
			const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

			await client.root(async (ctx) => {
				const studio = await ctx.get(TomStudio, {});

				try {
					const drill = JSON.parse(
						await studio.readPracticeSource(
							{ studyId: "study-technique", revision: "rev-1", stage: "guitar" },
							ctx,
						),
					) as PracticeSource;

					assert.equal(drill.studyId, "study-technique");
					assert.equal(drill.instrumentId, "nylon-guitar");
					assert.equal(drill.topicId, "partido-alto");
					assert.equal(drill.sourcePath, "studies/study-technique/rev-1/arpeggio.alphatex");
					assert.equal(drill.bpm, 76);
					assert.ok(drill.scoreSource?.includes("3.5") === true);

					await assert.rejects(
						studio.readPracticeSource({ studyId: "study-waiting", revision: "rev-1", stage: "guitar" }, ctx),
						/no accepted revision/u,
					);

					await assert.rejects(
						studio.readPracticeSource({ studyId: "study-rhythm", revision: "rev-1", stage: "guitar" }, ctx),
						/does not open in guitar-stage/u,
					);

					await assert.rejects(
						studio.readPracticeSource({ studyId: "study-technique", revision: "rev-1", stage: "piano" }, ctx),
						/add an instrument/u,
					);

					const song = JSON.parse(
						await studio.readPracticeSource({ songId: "my-song", stage: "guitar" }, ctx),
					) as PracticeSource;

					assert.equal(song.sourcePath, "songs/my-song/score.alphatex");
					assert.equal(song.bpm, 70);
					assert.ok(song.scoreSource?.startsWith("\\tempo 80") === true);

					const patterns = JSON.parse(await studio.readRhythmLibrary({}, ctx)) as {
						studyId: string;
						revision: string;
						topicId?: string;
						pattern: { lanes: { steps: number[] }[] };
					}[];

					assert.deepEqual(
						patterns.map((entry) => [entry.studyId, entry.revision, entry.topicId]),
						[["study-rhythm", "rev-1", "partido-alto"]],
					);

					const edited = patterns[0]?.pattern;
					assert.ok(edited !== undefined);
					edited.lanes[0]?.steps.splice(1, 1, 2);

					await studio.savePracticePattern(
						{ studyId: "study-rhythm", revision: "rev-1", pattern: JSON.stringify(edited) },
						ctx,
					);

					await assert.rejects(
						studio.savePracticePattern(
							{ studyId: "study-rhythm", revision: "rev-1", pattern: JSON.stringify(edited) },
							ctx,
						),
						/reload/u,
					);
				} finally {
					studio.release();
				}
			}, context);

			const item = await new StudyStore(libraryDir).getStudy("study-rhythm");
			assert.ok(item !== undefined);
			assert.equal(item.acceptedRevision, "rev-2");
			assert.equal(item.revisions.at(-1)?.creator.kind, "human");
			assert.equal(item.revisions[0]?.state, "superseded");
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);

			if (PREV_LIBRARY_DIR === undefined) {
				delete process.env["TOM_LIBRARY_DIR"];
			} else {
				process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
			}

			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});

const BUILT_IN = /Chega de Saudade|Wave|Águas de Março|Bossa Nova batida|Partido Alto \\(preset\\)/u;

describe("Tom Stages and Rhythm Lab in Chromium, fed by the library", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-live-practice-browser-")));
		libraryDir = join(tempRoot, "library");
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir }, theme: "light" }));
		await seedPractice(libraryDir);
		process.env["TOM_LIBRARY_DIR"] = libraryDir;

		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-nav-topic="partido-alto"]') !== null`);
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

	it("opens the Stage empty with a library picker and no built-in content", async () => {
		await page.browser.click('[data-tom-nav="stage"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-stage-picker] [data-tom-stage-pick-study="study-technique"]') !== null`,
		);

		const shown = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-view="stage"]').textContent`,
		);

		assert.doesNotMatch(shown, BUILT_IN);

		assert.equal(
			await page.browser.evaluate<boolean>(
				`document.querySelector('[data-tom-stage-pick-study="study-waiting"]') === null`,
			),
			true,
		);

		assert.equal(
			await page.browser.evaluate<boolean>(`document.querySelector('[data-tom-stage-shell]') === null`),
			true,
		);
	});

	it("practises an accepted study item on the Guitar Stage from its topic, with the topic's chat beside it", async () => {
		await page.browser.click('[data-tom-nav-topic="partido-alto"]');
		await page.browser.wait(`document.querySelector('[data-tom-study-practise="study-technique"]') !== null`);
		await page.browser.click('[data-tom-study-practise="study-technique"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-practice-source="studies/study-technique/rev-1/arpeggio.alphatex"]') !== null`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-stage-shell] [data-tom-score-canvas] svg') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-stage-chat] [data-tom-chat-session]') !== null`);

		const shown = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-view="stage"]').textContent`,
		);

		assert.match(shown, /Giuliani Op\. 1/u);
		assert.doesNotMatch(shown, BUILT_IN);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("opens Rhythm Lab empty, then on the accepted pattern from its topic, and saves a grid edit as the person's revision", async () => {
		await page.browser.click('[data-tom-nav="rhythm"]');
		await page.browser.wait(`document.querySelector('[data-tom-rhythm-empty="true"]') !== null`);
		assert.equal(await page.browser.evaluate<number>(`document.querySelectorAll('[data-tom-grid-cell]').length`), 0);

		assert.doesNotMatch(
			await page.browser.evaluate<string>(`document.querySelector('[data-tom-view="rhythm-lab"]').textContent`),
			BUILT_IN,
		);

		await page.browser.click('[data-tom-nav-topic="partido-alto"]');
		await page.browser.wait(`document.querySelector('[data-tom-practise-rhythm="study-rhythm"]') !== null`);
		await page.browser.click('[data-tom-practise-rhythm="study-rhythm"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-source-path]')?.textContent?.includes('studies/study-rhythm/rev-1/rhythm-pattern.json') === true`,
		);

		await page.browser.wait(`document.querySelectorAll('[data-tom-grid-cell]').length === 48`);

		await page.browser.click('[data-tom-grid-cell="surdo:1"]');
		await page.browser.click('[data-tom-save-pattern="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-source-path]')?.textContent?.includes('rev-2') === true`,
		);

		const item = await new StudyStore(libraryDir).getStudy("study-rhythm");
		assert.ok(item !== undefined);
		assert.equal(item.acceptedRevision, "rev-2");
		assert.equal(item.revisions.at(-1)?.creator.kind, "human");

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

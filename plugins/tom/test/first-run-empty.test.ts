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

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const shows = (text: string): string => `document.body.innerText.includes(${JSON.stringify(text)})`;

describe("Tom clean empty first-run (no pre-populated mock data)", () => {
	it("returns zero pre-populated items and calm default modules for an empty libraryDir", async () => {
		const tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-empty-server-")));
		const libraryDir = join(tempRoot, "library");
		process.env["TOM_LIBRARY_DIR"] = libraryDir;

		const server = await testServer({ plugins: [ROOT] }, context);

		try {
			const me = await owner(server, context);
			const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

			const snapshot = await client.root(async (ctx) => {
				const studio = await ctx.get(TomStudio, {});

				try {
					return await studio.refresh({}, ctx);
				} finally {
					studio.release();
				}
			}, context);

			assert.equal(snapshot.onboardingCompleted, false);
			assert.deepEqual(snapshot.instruments, []);
			assert.deepEqual(snapshot.songs, []);
			assert.deepEqual(snapshot.compositions, []);
			assert.deepEqual(snapshot.references, []);
			assert.deepEqual(snapshot.skills, []);
			assert.deepEqual(snapshot.practiceLogs, []);
			assert.deepEqual(snapshot.mixReports, []);
			assert.deepEqual(snapshot.collabThreads, []);
			assert.deepEqual(snapshot.topics, []);

			assert.equal(snapshot.config.modules.instruments, true);
			assert.equal(snapshot.config.modules.repertoire, true);
			assert.equal(snapshot.config.modules.compositions, true);
			assert.equal(snapshot.config.modules.rhythm, true);
			assert.equal(snapshot.config.modules.practiceLogs, true);

			assert.equal(snapshot.config.modules.drills, false);
			assert.equal(snapshot.config.modules.earTraining, false);
			assert.equal(snapshot.config.modules.motifs, false);
			assert.equal(snapshot.config.modules.references, false);
			assert.equal(snapshot.config.modules.skills, false);
			assert.equal(snapshot.config.modules.genres, false);
			assert.equal(snapshot.config.modules.mixReports, false);
			assert.equal(snapshot.config.modules.harmonicAnalysis, false);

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

describe("Tom clean empty states across all views in Chromium", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-empty-browser-")));
		libraryDir = join(tempRoot, "library");

		const config = createDefaultTomConfig({
			storage: { libraryDir },
			modules: {
				skills: true,
				genres: true,
				drills: true,
				earTraining: true,
				motifs: true,
				mixReports: true,
			},
			theme: "light",
		});

		await saveTomConfig(config);
		process.env["TOM_LIBRARY_DIR"] = libraryDir;

		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-view="home"]') !== null`);
	});

	after(async () => {
		await page.close(context);

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}

		if (tempRoot.length > 0) {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it("renders calm empty states in Home, Stage, Skills, Genres, Collab, Rhythm Lab, and Drills with zero fake data", async () => {
		// Studio Home empty state
		await page.browser.wait(`document.querySelector('[data-tom-home-empty="true"]') !== null`);
		await page.browser.wait(shows("Your library is empty"));
		await page.browser.wait(`document.querySelector('[data-tom-chat-session] [contenteditable="true"]') !== null`);

		// Practice Stage empty state (does not pretend Chega de Saudade is in library)
		await page.browser.click('[data-tom-nav="stage"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-empty="true"]') !== null`);
		await page.browser.wait(shows("Open Practice Sandbox"));

		// Skills Map empty state (zero overwhelming 20-node graph)
		await page.browser.click('[data-tom-nav="skills"]');
		await page.browser.wait(`document.querySelector('[data-tom-skills-empty="true"]') !== null`);
		await page.browser.wait(shows("No skills tracked yet"));

		// Async Review empty state (zero fake Sem Perdão / Garota de Ipanema threads)
		await page.browser.click('[data-tom-nav="collab"]');
		await page.browser.wait(`document.querySelector('[data-tom-collab-empty="true"]') !== null`);
		await page.browser.wait(shows("No shared reviews yet"));

		// Rhythm Lab starts with empty timing curve (0 fake takes)
		await page.browser.click('[data-tom-nav="rhythm"]');
		await page.browser.wait(`document.querySelector('[data-tom-curve-empty="true"]') !== null`);

		const rhythmCurvePoints = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-tom-offset-curve="true"] [data-tom-curve-point]').length`,
		);

		assert.equal(rhythmCurvePoints, 0);

		// Drills & Ear Lab starts with 0 fake rep bars, 0 fake motifs, 0 fake snippets
		await page.browser.click('[data-tom-nav="drills"]');
		await page.browser.wait(`document.querySelector('[data-tom-rep-chart-empty="true"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-motifs-empty="true"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-snippets-empty="true"]') !== null`);

		// Genre Lenses starts empty and lets user explicitly add a built-in genre on demand
		await page.browser.click('[data-tom-nav="genres"]');
		await page.browser.wait(`document.querySelector('[data-tom-genres-empty="true"]') !== null`);
		await page.browser.click('[data-tom-genre-add-toggle="true"]');
		await page.browser.click('[data-tom-genre-add-template="bossa-nova"]');
		await page.browser.wait(`document.querySelector('[data-tom-genre-active="bossa-nova"]') !== null`);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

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
import { LearnerStore } from "../src/library/index.ts";
import { createTomLibraryStore } from "../src/store/index.ts";
import { createDirectVisualSdk } from "../src/visual-sdk/index.ts";
import { createLibraryVisualPinStorage } from "../src/visual-sdk/pin-store.ts";
import { ACCEPTED_KINDS, seedTopic, TOPIC } from "./study-space-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];
const shows = (text: string): string => `document.body.innerText.includes(${JSON.stringify(text)})`;
const count = (selector: string): string => `document.querySelectorAll(${JSON.stringify(selector)}).length`;

function restoreEnv(): void {
	if (PREV_LIBRARY_DIR === undefined) {
		delete process.env["TOM_LIBRARY_DIR"];
	} else {
		process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
	}
}

describe("Tom study space server reads", () => {
	it("composes a topic's accepted items, hides check answers until graded, and records app-graded checks", async () => {
		const tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-study-space-")));
		const libraryDir = join(tempRoot, "library");
		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await seedTopic(libraryDir);

		const pinned = await createDirectVisualSdk({
			pinStorage: createLibraryVisualPinStorage(createTomLibraryStore(libraryDir)),
		}).pinVisual({
			entityKind: "study",
			entityId: "study-rhythm",
			visualId: "thumb-wheel",
			title: "Thumb wheel",
			html: "<main>wheel</main>",
		});

		assert.equal(pinned.filePath, join(libraryDir, "studies", "study-rhythm", "visuals", "thumb-wheel.html"));

		const server = await testServer({ plugins: [ROOT] }, context);

		try {
			const me = await owner(server, context);
			const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

			await client.root(async (ctx) => {
				const studio = await ctx.get(TomStudio, {});

				try {
					const space = await studio.readTopicSpace({ topic: TOPIC }, ctx);
					const byId = new Map(space.items.map((item) => [item.id, item]));

					assert.equal(space.topic.title, "Partido alto on nylon guitar");
					assert.equal(space.sources[0]?.note, "Partido alto primer");
					assert.equal(space.items.length, ACCEPTED_KINDS.length + 3);
					assert.equal(byId.get("study-waiting")?.status, "proposed");
					assert.equal(byId.get("study-waiting")?.accepted, undefined);
					assert.equal(byId.get("study-dropped")?.status, "dropped");
					assert.equal(byId.get("study-dropped")?.accepted, undefined);
					assert.equal(byId.get("study-explanation")?.editedByPerson, true);
					assert.equal(byId.get("study-explanation")?.accepted?.creator, "human");
					assert.equal(byId.get("study-rhythm")?.editedByPerson, false);

					assert.deepEqual(
						byId.get("study-rhythm")?.pinnedVisuals.map((visual) => visual.id),
						["thumb-wheel"],
					);

					const probe = byId.get("study-probe")?.accepted?.files.find((file) => file.name === "probe.json");
					assert.ok(probe !== undefined);
					assert.equal("answerIndex" in (JSON.parse(probe.content) as object), false);
					assert.deepEqual(space.checks, []);

					const wrong = await studio.answerStudyCheck(
						{ studyId: "study-probe", revision: "rev-1", response: "Dm7", choiceIndex: 0 },
						ctx,
					);

					assert.deepEqual(wrong, { passed: false, answerIndex: 1 });

					const ear = await studio.answerStudyCheck(
						{ studyId: "study-ear", revision: "rev-1", response: "Gmaj7", passed: true },
						ctx,
					);

					assert.equal(ear.passed, true);

					await assert.rejects(
						studio.answerStudyCheck({ studyId: "study-waiting", revision: "rev-1", response: "x" }, ctx),
						/not the accepted revision/u,
					);

					await assert.rejects(
						studio.answerStudyCheck({ studyId: "study-genre", revision: "rev-1", response: "x" }, ctx),
						/no check the app can grade/u,
					);

					const graded = await studio.readTopicSpace({ topic: TOPIC }, ctx);

					assert.deepEqual(
						graded.checks
							.map((check) => [check.studyId, check.passed])
							.sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
						[
							["study-ear", true],
							["study-probe", false],
						],
					);

					const library = await studio.readLibraryIndex({}, ctx);
					const rows = new Map(library.studies.map((row) => [row.id, row]));
					assert.equal(rows.size, ACCEPTED_KINDS.length + 3);
					assert.equal(rows.get("study-dropped")?.status, "dropped");
					assert.deepEqual(rows.get("study-rhythm")?.topicIds, [TOPIC]);

					assert.equal(
						(JSON.parse(rows.get("study-rhythm")?.itemJson ?? "{}") as { purpose?: string }).purpose,
						"study",
					);
				} finally {
					studio.release();
				}
			}, context);

			const results = await new LearnerStore(libraryDir).listProbeResults();

			assert.deepEqual(
				results.map((result) => result.evaluation.grader),
				["app", "app"],
			);

			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);
			restoreEnv();
			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});

describe("Tom study space and library files in Chromium", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-study-space-browser-")));
		libraryDir = join(tempRoot, "library");
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir }, theme: "light" }));
		await seedTopic(libraryDir);
		process.env["TOM_LIBRARY_DIR"] = libraryDir;

		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-nav-topic="${TOPIC}"]') !== null`);
	});

	after(async () => {
		await page.close(context);
		restoreEnv();

		if (tempRoot.length > 0) {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it("renders a topic's accepted items as shared blocks, with pending proposals to decide and dropped items kept apart", async () => {
		await page.browser.click(`[data-tom-nav-topic="${TOPIC}"]`);
		await page.browser.wait(`document.querySelector('[data-tom-view="topic-study"] [data-tom-study]') !== null`);
		await page.browser.wait(shows("You asked on"));

		assert.equal(await page.browser.evaluate<number>(count("[data-tom-study]")), ACCEPTED_KINDS.length + 1);
		assert.equal(await page.browser.evaluate<number>(count('[data-tom-rhythm-grid] td[data-hit="accent"]')), 5);
		await page.browser.wait(`document.querySelector('[data-tom-study-score] svg') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-fretboard] [data-tom-fret]') !== null`);

		await page.browser.wait(
			`document.querySelector('[data-tom-study="study-visual"] iframe[sandbox="allow-scripts"]') !== null`,
		);

		assert.equal(await page.browser.evaluate<number>(count("[data-tom-rung]")), 5);
		assert.equal(await page.browser.evaluate<number>(count("[data-tom-skill-step]")), 3);
		await page.browser.wait(`document.querySelector('[data-tom-skill-step][data-state="now"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-genre] [data-tom-harmony]') !== null`);
		await page.browser.wait(shows("In my words: the bass slides down a half step."));

		await page.browser.wait(
			`document.querySelector('[data-tom-study="study-explanation"] [data-tom-study-state="edited"]') !== null`,
		);

		await page.browser.wait(shows("Partido alto primer"));

		await page.browser.wait(
			`document.querySelector('[data-tom-study-waiting] [data-tom-study-card="study-waiting"]') !== null`,
		);

		assert.equal(await page.browser.evaluate<number>(count('[data-tom-study="study-waiting"]')), 0);
		await page.browser.wait(`document.querySelector('[data-tom-study-dropped-item="study-dropped"]') !== null`);
		assert.equal(await page.browser.evaluate<number>(count('[data-tom-study="study-dropped"]')), 0);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("grades a choice check in the app and reaches the controls by keyboard", async () => {
		await page.browser.wait(
			`document.querySelector('[data-tom-study="study-probe"] [data-tom-check-state="untried"]') !== null`,
		);

		await page.browser.click('[data-tom-study="study-probe"] .tom-study-choice:nth-of-type(1) input');
		await page.browser.wait(`document.querySelector('[data-tom-check-result="wrong"]') !== null`);

		await page.browser.wait(
			`document.querySelector('[data-tom-study="study-probe"] .tom-study-choice[data-result="right"]') !== null`,
		);

		await page.browser.wait(
			`document.querySelector('[data-tom-study="study-probe"] [data-tom-check-state="missed"]') !== null`,
		);

		const focusable = await page.browser.evaluate<boolean>(
			`[...document.querySelectorAll('[data-tom-study] button, [data-tom-study] input')].every((el) => el.tabIndex === 0 && (el.textContent?.trim() || el.closest('label')?.textContent?.trim() || el.getAttribute('aria-label')))`,
		);

		assert.equal(focusable, true);

		await page.browser.evaluate(`document.querySelector('[data-tom-rung]:nth-of-type(3)').focus()`);
		await page.browser.enter();

		await page.browser.wait(
			`document.querySelector('[data-tom-rung]:nth-of-type(3)')?.getAttribute('aria-pressed') === 'true'`,
		);

		await page.browser.wait(
			`document.querySelector('[data-tom-study="study-technique"] [data-tom-study-play]')?.textContent?.includes('92 BPM') === true`,
		);

		await page.browser.evaluate(`document.querySelector('[data-tom-topic-tab="files"]').focus()`);
		await page.browser.enter();

		await page.browser.wait(
			`document.querySelector('[data-tom-view="topic-study"] [data-tom-library-row="study-dropped"]') !== null`,
		);

		await page.browser.click('[data-tom-topic-tab="study"]');
		await page.browser.wait(`document.querySelector('[data-tom-study="study-rhythm"]') !== null`);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("lists every study item as files in Library files, with waiting and dropped filters", async () => {
		await page.browser.click('[data-tom-nav="library"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="library"] [data-tom-library-row]') !== null`);
		assert.equal(await page.browser.evaluate<number>(count("[data-tom-library-row]")), ACCEPTED_KINDS.length + 3);
		await page.browser.wait(shows("never shown as lessons"));

		await page.browser.click('[data-tom-library-filter="waiting"]');
		await page.browser.wait(`${count("[data-tom-library-row]")} === 1`);

		await page.browser.wait(
			`document.querySelector('[data-tom-library-row="study-waiting"] [data-tom-library-state="proposed"]') !== null`,
		);

		await page.browser.click('[data-tom-library-filter="dropped"]');
		await page.browser.wait(`${count("[data-tom-library-row]")} === 1`);

		await page.browser.wait(
			`document.querySelector('[data-name="item.json preview"]')?.textContent?.includes('"dropped"') === true`,
		);

		await page.browser.click('[data-tom-library-filter="all"]');

		await page.browser.evaluate(
			`document.querySelector('[data-tom-library-row="study-explanation"] .tom-library-pick').focus()`,
		);

		await page.browser.enter();

		await page.browser.wait(
			`document.querySelector('[data-tom-library-row="study-explanation"]')?.getAttribute('aria-current') === 'true'`,
		);

		await page.browser.wait(shows("Tom, edited by you"));

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("renders the study space in dark theme and in PT-BR", async () => {
		await page.browser.click(`[data-tom-nav-topic="${TOPIC}"]`);
		await page.browser.wait(`document.querySelector('[data-tom-study="study-rhythm"]') !== null`);
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);

		const darkBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(darkBg, "rgb(20, 18, 16)");

		const cardBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('[data-tom-study="study-rhythm"]')).backgroundColor`,
		);

		assert.equal(cardBg, "rgb(29, 26, 23)");

		const me = await owner(page.server, context);
		const client = await page.server.client({ kind: "person", person: me.person, name: me.name }, context);

		await client.root(async (ctx) => {
			const studio = await ctx.get(TomStudio, {});

			try {
				const { config } = await studio.refresh({}, ctx);

				await studio.saveConfig({ ...config, i18n: { ...config.i18n, locale: "pt-BR" } }, ctx);
			} finally {
				studio.release();
			}
		}, context);

		await page.browser.wait(shows("Você pediu em"));
		await page.browser.wait(shows("Arquivos"));
		await page.browser.wait(shows("Aceito"));
		await page.browser.wait(shows("Editado por você"));
		await page.browser.wait(shows("Perguntar ao Tom sobre este tópico"));
		await page.browser.wait(shows("Como tocar"));

		await page.browser.click('[data-tom-nav="library"]');
		await page.browser.wait(shows("Itens de estudo"));
		await page.browser.wait(shows("Descartados 1"));

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

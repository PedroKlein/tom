import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import type { Song } from "../src/domain/index.ts";
import {
	applyProbeSubmission,
	applySkillTransition,
	buildDailyPracticePlan,
	CIRCLE_OF_FOURTHS_KEYS,
	computeMinimalDependencyTree,
	createStarterGenres,
	createStarterSkills,
	evaluateProbeResponse,
	findRustySongs,
	getWeeklyKeyForDate,
	LEVEL_PROBE_ITEMS,
	recordPracticeSession,
	resolveGenreLens,
	SkillTransitionError,
} from "../src/learnharness/index.ts";
import { LearnerStore } from "../src/library/index.ts";
import { TomLibraryStore } from "../src/store/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const shows = (text: string): string => `document.body.innerText.includes(${JSON.stringify(text)})`;

function makeSong(overrides: Partial<Song> & { readonly id: string; readonly title: string }): Song {
	const now = "2026-04-01T12:00:00.000Z";

	return {
		id: overrides.id,
		title: overrides.title,
		artist: overrides.artist ?? "Tom Jobim",
		instrumentIds: overrides.instrumentIds ?? ["guitar-nylon"],
		genreIds: overrides.genreIds ?? ["bossa-nova"],
		state: overrides.state ?? "playable",
		key: overrides.key ?? "D",
		bpmCurrent: overrides.bpmCurrent ?? 92,
		bpmTarget: overrides.bpmTarget ?? 118,
		bpmHistory: overrides.bpmHistory ?? [],
		sections: overrides.sections ?? [],
		focusClips: overrides.focusClips ?? [],
		verifiedBars: overrides.verifiedBars ?? [],
		...(overrides.lastPracticedAt !== undefined ? { lastPracticedAt: overrides.lastPracticedAt } : {}),
		createdAt: overrides.createdAt ?? now,
		updatedAt: overrides.updatedAt ?? now,
	};
}

describe("LearnHarness, Skills Dependency Map, Genre Lens & Routines core", () => {
	it("enforces prerequisite gating and evidence-gated Held transitions on Skills Graph", () => {
		const skills = createStarterSkills("2026-04-01T00:00:00.000Z");
		const triads = skills.find((s) => s.id === "triads-7th-chords");
		const tritone = skills.find((s) => s.id === "tritone-resolution");
		const secondary = skills.find((s) => s.id === "secondary-dominants");

		assert.equal(triads?.status, "ready");
		assert.equal(tritone?.status, "locked");
		assert.equal(secondary?.status, "locked");

		// Cannot mark Held without concrete evidence
		assert.throws(
			() =>
				applySkillTransition(skills, {
					skillId: "triads-7th-chords",
					targetStatus: "held",
				}),
			SkillTransitionError,
		);

		// Cannot move a locked skill to checking while prerequisites are unheld
		assert.throws(
			() =>
				applySkillTransition(skills, {
					skillId: "tritone-resolution",
					targetStatus: "checking",
				}),
			SkillTransitionError,
		);

		// Marking triads Held with concrete evidence unlocks tritone-resolution and deceptive-cadence
		const afterTriads = applySkillTransition(skills, {
			skillId: "triads-7th-chords",
			targetStatus: "held",
			evidence: {
				kind: "check",
				summary: "Spelled and played Dm7, G7, and Cmaj7 cleanly.",
			},
		});

		assert.equal(afterTriads.find((s) => s.id === "triads-7th-chords")?.status, "held");
		assert.equal(afterTriads.find((s) => s.id === "tritone-resolution")?.status, "ready");
		assert.equal(afterTriads.find((s) => s.id === "deceptive-cadence")?.status, "ready");
		assert.equal(afterTriads.find((s) => s.id === "secondary-dominants")?.status, "locked");

		// Minimal dependency tree skips already-held triads-7th-chords
		const tree = computeMinimalDependencyTree(afterTriads, "secondary-dominants");

		assert.deepEqual(
			tree.skippedHeld.map((s) => s.id),
			["triads-7th-chords"],
		);

		assert.deepEqual(
			tree.missingSteps.map((s) => s.id),
			["tritone-resolution", "deceptive-cadence", "secondary-dominants"],
		);
	});

	it("evaluates interactive Level Probe responses (keyboard, choices, gaps) and builds minimal study plan", () => {
		const skills = createStarterSkills("2026-04-01T00:00:00.000Z");
		const cadenceItem = LEVEL_PROBE_ITEMS.find((item) => item.id === "probe-cadence-tritone");
		assert.ok(cadenceItem !== undefined);

		const keyboardEval = evaluateProbeResponse(cadenceItem, {
			probeId: cadenceItem.id,
			selectedNotes: ["F", "G", "B", "D"],
			thinkOutLoud: "B pulls up to C and F pulls down to E.",
		});

		assert.equal(keyboardEval.passed, true);
		assert.equal(keyboardEval.gapFlagged, false);

		const outcome = applyProbeSubmission(skills, [
			{ probeId: "probe-treble-reading", selectedChoiceId: "c5" },
			{ probeId: "probe-triads-7th", selectedNotes: ["D", "F", "A", "C"] },
			{ probeId: "probe-bass-clef", markedAsGap: true },
		]);

		assert.ok(outcome.heldSkillIds.includes("treble-clef-reading"));
		assert.ok(outcome.heldSkillIds.includes("triads-7th-chords"));
		assert.ok(outcome.gapSkillIds.includes("bass-clef-anchors"));

		// Minimal study plan includes bass-clef-anchors and skips already-held treble-clef-reading
		assert.ok(outcome.minimalStudyPlan.some((s) => s.id === "bass-clef-anchors"));
		assert.ok(!outcome.minimalStudyPlan.some((s) => s.id === "treble-clef-reading"));
		assert.ok(outcome.skippedHeldSkills.some((s) => s.id === "treble-clef-reading"));
	});

	it("rotates Tom da semana deterministically across 12 Circle of Fourths keys per ISO week", () => {
		const seenKeys = new Set<string>();
		const base = Date.UTC(2026, 0, 5); // Monday of 2026-W02

		for (let week = 0; week < 12; week += 1) {
			const date = new Date(base + week * 7 * 86_400_000);
			const info = getWeeklyKeyForDate(date);
			seenKeys.add(info.key);
		}

		assert.equal(seenKeys.size, CIRCLE_OF_FOURTHS_KEYS.length);

		// Deterministic for same ISO week (Monday vs Friday of same week)
		const monday = getWeeklyKeyForDate("2026-04-06T09:00:00.000Z");
		const friday = getWeeklyKeyForDate("2026-04-10T18:00:00.000Z");
		assert.equal(monday.isoWeek, friday.isoWeek);
		assert.equal(monday.key, friday.key);
	});

	it("resurfaces rusty songs past threshold and builds full (30-40m) and short (15-20m) daily plans ending on an enjoyable piece", () => {
		const now = "2026-04-20T12:00:00.000Z";

		const songs: Song[] = [
			makeSong({
				id: "corcovado",
				title: "Corcovado",
				state: "playable",
				lastPracticedAt: "2026-03-25T12:00:00.000Z", // 26 days ago -> rusty
			}),
			makeSong({
				id: "wave",
				title: "Wave",
				state: "practicing",
				lastPracticedAt: "2026-04-18T12:00:00.000Z", // 2 days ago -> fresh
			}),
			makeSong({
				id: "desafinado",
				title: "Desafinado",
				state: "want-to-learn",
				lastPracticedAt: "2025-12-01T12:00:00.000Z", // want-to-learn ignored
			}),
		];

		const rusty = findRustySongs(songs, { now, thresholdDays: 14 });
		assert.equal(rusty.length, 1);
		const firstRusty = rusty[0];
		assert.ok(firstRusty !== undefined);
		assert.equal(firstRusty.songId, "corcovado");
		assert.equal(firstRusty.daysSincePracticed, 26);

		const skills = createStarterSkills(now);
		const fullPlan = buildDailyPracticePlan({ mode: "full", songs, skills, now });
		const shortPlan = buildDailyPracticePlan({ mode: "short", songs, skills, now });

		assert.ok(fullPlan.totalMinutes >= 30 && fullPlan.totalMinutes <= 40);
		assert.ok(shortPlan.totalMinutes >= 15 && shortPlan.totalMinutes <= 20);
		assert.equal(fullPlan.endsOnEnjoyablePiece, true);
		assert.equal(shortPlan.endsOnEnjoyablePiece, true);
		assert.equal(fullPlan.blocks.at(-1)?.isEnjoyableClosing, true);
		assert.equal(shortPlan.blocks.at(-1)?.isEnjoyableClosing, true);
	});

	it("persists automatic PracticeLogEntry to monthly practice/YYYY-MM.jsonl", async () => {
		const tempDir = await realpath(await mkdtemp(join(tmpdir(), "tom-practice-log-")));

		try {
			const store = new TomLibraryStore(tempDir);

			const entry = await recordPracticeSession(store, {
				date: "2026-04-15T19:30:00.000Z",
				instrumentId: "guitar-nylon",
				blocks: [
					{ kind: "rhythm", label: "Bossa batida 92 BPM", durationMin: 10, bpmAchieved: 92 },
					{
						kind: "song",
						itemId: "chega-de-saudade",
						label: "Chega de Saudade",
						durationMin: 15,
						bpmAchieved: 104,
					},
				],
				endedOnEnjoyablePiece: true,
			});

			assert.equal(entry.durationMin, 25);
			assert.ok(entry.weeklyKey !== undefined && entry.weeklyKey.length > 0);

			const jsonlPath = join(tempDir, "practice", "2026-04.jsonl");
			const raw = await readFile(jsonlPath, "utf8");
			assert.ok(raw.includes("Chega de Saudade"));

			const logs = await store.listPracticeLogs({ month: "2026-04" });
			assert.equal(logs.length, 1);
			assert.equal(logs[0]?.endedOnEnjoyablePiece, true);
		} finally {
			await rm(tempDir, { recursive: true, force: true });
		}
	});

	it("localizes Genre Lens harmony templates using International and Brazilian chord conventions", () => {
		const genres = createStarterGenres("2026-04-01T00:00:00.000Z");
		const bossa = genres.find((g) => g.id === "bossa-nova");
		assert.ok(bossa !== undefined);

		const brResolved = resolveGenreLens({
			genre: bossa,
			songs: [],
			references: [],
			skills: createStarterSkills(),
			i18n: {
				noteNaming: "letter",
				chordStyle: "brazilian",
				bilingualMode: "pt-BR-en",
			},
		});

		const firstSteps = brResolved.harmonyTemplates[0]?.steps ?? [];
		assert.equal(firstSteps[0]?.localizedChord, "D7M");
		assert.equal(firstSteps[1]?.localizedChord, "Bb°");
	});
});

describe("tom.app Phase 4 views in Chromium (~probe, ~skills, ~genres, ~rhythm)", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-p4-browser-")));
		libraryDir = join(tempRoot, "library");

		const config = createDefaultTomConfig({
			storage: { libraryDir },
			modules: {
				skills: true,
				genres: true,
			},
			i18n: {
				locale: "en",
				noteConvention: "letter",
				chordConvention: "brazilian",
				bilingualMode: { enabled: true, secondaryLocale: "pt-BR" },
			},
			theme: "light",
		});

		await saveTomConfig(config);
		const store = new TomLibraryStore(libraryDir);

		await new LearnerStore(libraryDir).saveSkills(createStarterSkills(), 0);

		await store.saveSong(
			makeSong({
				id: "chega-de-saudade",
				title: "Chega de Saudade",
				artist: "João Gilberto",
				genreIds: ["bossa-nova"],
				key: "Dm",
				bpmCurrent: 92,
				bpmTarget: 118,
			}),
		);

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

	it("renders ~probe (LevelProbeView) with engraved ScoreCanvas and real-time Live Skills Map updates", async () => {
		await page.browser.click('[data-tom-nav="probe"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="probe"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-probe-id="probe-treble-reading"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-view="probe"] svg') !== null`);

		// Answer Probe 1 correctly (c5) + think out loud -> Live Skills Map marks Treble Clef Reading as Held
		await page.browser.click('[data-tom-probe-choice="c5"]');
		await page.browser.type('[data-tom-probe-think="true"]', "Third space C5 anchor");
		await page.browser.click('[data-tom-probe-submit="true"]');

		await page.browser.wait(`document.querySelector('[data-tom-probe-id="probe-triads-7th"]') !== null`);

		await page.browser.wait(
			`document.querySelector('[data-tom-live-skill="treble-clef-reading"]')?.textContent?.includes("Held") === true`,
		);

		// Play cadence button works cleanly without console errors
		await page.browser.click('[data-tom-probe-play="true"]');
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("renders ~skills (SkillsMapView) with SVG dependency graph, domain filters, bilingual inspector, and evidence-gated Held check", async () => {
		await page.browser.click('[data-tom-nav="skills"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="skills"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-skill-node="secondary-dominants"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-skill-bilingual="true"]') !== null`);
		await page.browser.wait(shows("Dominantes Secundários"));

		// Filter to Theory & Harmony domain
		await page.browser.click('[data-tom-skills-domain="theory"]');
		await page.browser.wait(`document.querySelector('[data-tom-skill-node="triads-7th-chords"]') !== null`);

		// Select root skill triads-7th-chords and verify empty evidence is rejected, then valid evidence marks Held
		await page.browser.click('[data-tom-skill-node="triads-7th-chords"]');
		await page.browser.click('[data-tom-skill-mark-held="true"]');
		await page.browser.wait(`document.querySelector('[role="alert"]') !== null`);

		await page.browser.type('[data-tom-skill-evidence-input="true"]', "Played all 7th inversions at 90 BPM");
		await page.browser.click('[data-tom-skill-mark-held="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-inspector-status="true"]')?.textContent?.includes("Held") === true`,
		);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("renders ~genres (GenreLensView) with localized Brazilian chords, switches genres, and links directly to ~rhythm (RhythmLabView)", async () => {
		await page.browser.click('[data-tom-nav="genres"]');
		await page.browser.wait(`document.querySelector('[data-tom-genres-empty="true"]') !== null`);
		await page.browser.click('[data-tom-genre-add-toggle="true"]');
		await page.browser.click('[data-tom-genre-add-template="bossa-nova"]');
		await page.browser.wait(`document.querySelector('[data-tom-genre-active="bossa-nova"]') !== null`);
		await page.browser.click('[data-tom-genre-add-toggle="true"]');
		await page.browser.click('[data-tom-genre-add-template="samba"]');
		await page.browser.click('[data-tom-genre-item="bossa-nova"]');
		await page.browser.wait(`document.querySelector('[data-tom-genre-active="bossa-nova"]') !== null`);
		await page.browser.wait(shows("D7M"));
		await page.browser.wait(shows("Chega de Saudade"));

		// Play cadence works cleanly
		await page.browser.click('[data-tom-genre-play-cadence="bossa-wave-opening"]');

		// Switch to Samba / Partido Alto
		await page.browser.click('[data-tom-genre-item="samba"]');
		await page.browser.wait(`document.querySelector('[data-tom-genre-active="samba"]') !== null`);
		await page.browser.wait(shows("Partido Alto"));

		// Click Practice groove -> opens ~rhythm (RhythmLabView wired in TomShell)
		await page.browser.click('[data-tom-genre-practice-groove="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="rhythm"]') !== null`);
		await page.browser.wait(shows("Rhythm Lab"));

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("renders ~skills, ~genres, ~probe, and ~rhythm cleanly in both light (Papel Pólen) and dark (Jacarandá Night) themes", async () => {
		// Switch to Dark theme
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);

		const darkBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(darkBg, "rgb(20, 18, 16)");

		// Verify all four views render in dark mode with zero errors
		for (const nav of ["probe", "skills", "genres", "rhythm"] as const) {
			await page.browser.click(`[data-tom-nav="${nav}"]`);
			await page.browser.wait(`document.querySelector('[data-tom-view="${nav}"]') !== null`);
		}

		// Switch back to Light theme
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "light"`);

		const lightBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(lightBg, "rgb(248, 244, 236)");

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

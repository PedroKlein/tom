import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { parseDrill, parseEarDrill, parseMotif } from "../src/domain/index.ts";
import {
	advanceBackingLoopKey,
	buildKeyCadenceMidi,
	CANONICAL_EQ_BANDS_HZ,
	createBackingLoopState,
	createChordQualityPrompt,
	createDefaultByEarSnippets,
	createDefaultTechniqueDrill,
	createDefaultVocabularyMotifs,
	createEqFrequencyPrompt,
	createFunctionalDegreePrompt,
	createInitialEarStats,
	createTempoLadderState,
	evaluateKeyCycle,
	generate12KeyCycle,
	getTempoLadderSteps,
	gradeEarAnswer,
	markMotifKeyPracticed,
	markSnippetHeld,
	playEarPromptAudio,
	recordTempoLadderRep,
	resetTempoLadderState,
	snippetToEarDrill,
	toDrillTempoLadderConfig,
	toEarDrillAttempt,
	toggleBackingLoop,
	toggleCompletedKey,
	transposeChordSymbol,
	transposeMotif,
} from "../src/drills/index.ts";
import type { MusicI18nPreferences } from "../src/i18n/index.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const BRAZILIAN_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

const INTERNATIONAL_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "international",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

const SOLFEGE_I18N: MusicI18nPreferences = {
	noteNaming: "solfege",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "unicode",
};

const GERMAN_I18N: MusicI18nPreferences = {
	noteNaming: "german",
	chordStyle: "international",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

describe("Phase 2 unit tests: Technique drills, 12-key cycle & Auto BPM tempo ladder", () => {
	it("generates 12-key cycles in all modes with regional i18n formatting", () => {
		const fifths = generate12KeyCycle("circle-of-fifths");

		assert.deepEqual(
			fifths.map((entry) => entry.key),
			["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F"],
		);

		const fourths = generate12KeyCycle("circle-of-fourths");

		assert.deepEqual(
			fourths.map((entry) => entry.key),
			["C", "F", "Bb", "Eb", "Ab", "Db", "Gb", "B", "E", "A", "D", "G"],
		);

		const chromaticFromD = generate12KeyCycle("chromatic", { startKey: "D" });
		assert.equal(chromaticFromD[0]?.key, "D");
		assert.equal(chromaticFromD.length, 12);

		const randA = generate12KeyCycle("random", { seed: 99 });
		const randB = generate12KeyCycle("random", { seed: 99 });

		assert.deepEqual(
			randA.map((e) => e.key),
			randB.map((e) => e.key),
		);

		assert.equal(new Set(randA.map((e) => e.key)).size, 12);

		const solfege = generate12KeyCycle("circle-of-fifths", { i18n: SOLFEGE_I18N });
		assert.equal(solfege[0]?.label, "Dó");
		assert.equal(solfege[1]?.label, "Sol");
		assert.equal(solfege[6]?.label, "Fá♯");

		const german = generate12KeyCycle("circle-of-fifths", { i18n: GERMAN_I18N });
		assert.equal(german[5]?.label, "H");
		assert.equal(german[10]?.label, "B");

		const summary = evaluateKeyCycle(fifths, ["C", "G", "Bb", "F"], "D");
		assert.equal(summary.heldCount, 4);
		assert.equal(summary.activeKey, "D");
		assert.equal(summary.entries[2]?.status, "now");
		assert.equal(summary.entries[0]?.status, "done");

		const updated = toggleCompletedKey(["C", "G"], "D");
		assert.deepEqual(updated, ["C", "G", "D"]);
		assert.deepEqual(toggleCompletedKey(updated, "G"), ["C", "D"]);
	});

	it("advances Auto BPM tempo ladder after N clean reps, handles misses, and matches Drill schema", () => {
		let state = createTempoLadderState({
			startBpm: 80,
			targetBpm: 96,
			stepBpm: 8,
			cleanRepsToAdvance: 3,
			dropBpmOnMiss: 4,
		});

		const r1 = recordTempoLadderRep(state, { clean: true, key: "D", date: "2026-06-01T10:00:00.000Z" });
		assert.equal(r1.advanced, false);
		assert.equal(r1.state.currentBpm, 80);
		assert.equal(r1.state.cleanStreak, 1);

		const r2 = recordTempoLadderRep(r1.state, { clean: true, key: "D", date: "2026-06-01T10:01:00.000Z" });
		assert.equal(r2.advanced, false);
		assert.equal(r2.state.cleanStreak, 2);

		const r3 = recordTempoLadderRep(r2.state, { clean: true, key: "D", date: "2026-06-01T10:02:00.000Z" });
		assert.equal(r3.advanced, true);
		assert.equal(r3.state.currentBpm, 88);
		assert.equal(r3.state.cleanStreak, 0);

		const miss = recordTempoLadderRep(r3.state, { clean: false, key: "D", date: "2026-06-01T10:03:00.000Z" });
		assert.equal(miss.dropped, true);
		assert.equal(miss.state.currentBpm, 84);
		assert.equal(miss.state.cleanStreak, 0);

		state = resetTempoLadderState(miss.state, false);
		assert.equal(state.currentBpm, 80);
		assert.equal(state.repHistory.length, 4);

		const steps = getTempoLadderSteps(state);

		assert.deepEqual(
			steps.map((s) => s.bpm),
			[80, 88, 96],
		);

		const defaultDrill = createDefaultTechniqueDrill();

		const parsed = parseDrill({
			...defaultDrill,
			tempoLadder: toDrillTempoLadderConfig(state),
			repHistory: state.repHistory,
		});

		assert.equal(parsed.repHistory.length, 4);
		assert.equal(parsed.tempoLadder?.repsPerStep, 3);
	});
});

describe("Phase 2 unit tests: Functional & EQ-frequency ear training and by-ear snippets", () => {
	it("builds I-IV-V-I cadences, grades functional & EQ prompts, and tracks accuracy stats", () => {
		const cadence = buildKeyCadenceMidi("D");
		assert.equal(cadence.length, 4);
		assert.deepEqual(cadence[0], cadence[3]);

		const degPrompt = createFunctionalDegreePrompt("D", { promptIndex: 0, i18n: BRAZILIAN_I18N });
		assert.equal(degPrompt.options.length, 4);
		assert.ok(degPrompt.options.some((opt) => opt.id === degPrompt.correctOptionId));

		const chordPromptBr = createChordQualityPrompt("D", { promptIndex: 0, i18n: BRAZILIAN_I18N });
		assert.ok(chordPromptBr.options.some((opt) => opt.label.includes("G7M")));

		const chordPromptIntl = createChordQualityPrompt("D", { promptIndex: 0, i18n: INTERNATIONAL_I18N });
		assert.ok(chordPromptIntl.options.some((opt) => opt.label.includes("Gmaj7")));

		const eqPrompt = createEqFrequencyPrompt({ promptIndex: 0, targetFrequencyHz: 1000, gainDb: 6 });
		assert.equal(eqPrompt.targetFrequencyHz, 1000);
		assert.equal(eqPrompt.correctOptionId, "eq-1000");
		assert.equal(CANONICAL_EQ_BANDS_HZ.length, 7);

		// Headless Node environment has no AudioContext -> safe fallback
		const playback = playEarPromptAudio(eqPrompt);
		assert.equal(playback.played, false);
		assert.equal(playback.reason, "audio-unavailable");

		let stats = createInitialEarStats();
		const res1 = gradeEarAnswer(stats, degPrompt, degPrompt.correctOptionId);
		assert.equal(res1.correct, true);
		assert.equal(res1.stats.accuracyPercent, 100);
		assert.equal(res1.stats.currentStreak, 1);

		const wrongEqOption = eqPrompt.options.find((opt) => opt.id !== eqPrompt.correctOptionId);
		assert.ok(wrongEqOption !== undefined);
		const res2 = gradeEarAnswer(res1.stats, eqPrompt, wrongEqOption.id);
		assert.equal(res2.correct, false);
		assert.equal(res2.stats.accuracyPercent, 50);
		assert.equal(res2.stats.currentStreak, 0);
		assert.equal(res2.stats.bestStreak, 1);

		stats = res2.stats;
		const attempt = toEarDrillAttempt(stats, "2026-06-01T12:00:00.000Z");

		assert.deepEqual(attempt, {
			date: "2026-06-01T12:00:00.000Z",
			score: 1,
			total: 2,
		});

		const snippets = createDefaultByEarSnippets();
		assert.equal(snippets.length, 3);
		const firstSnippet = snippets[0];
		assert.ok(firstSnippet !== undefined);
		const held = markSnippetHeld(firstSnippet, "2026-06-02T10:00:00.000Z");
		assert.equal(held.status, "held");

		const parsedEarDrill = parseEarDrill(snippetToEarDrill(held));
		assert.equal(parsedEarDrill.kind, "by-ear-snippet");
		assert.equal(parsedEarDrill.snippetBars, 4);
		assert.equal(parsedEarDrill.history[0]?.score, 4);
	});
});

describe("Phase 2 unit tests: Vocabulary motif transposition & backing-loop key cycling", () => {
	it("transposes motifs across 12 keys with Brazilian and International chord formatting", () => {
		const motifs = createDefaultVocabularyMotifs();
		const bossaMotif = motifs[0];
		const choroMotif = motifs[1];
		assert.ok(bossaMotif !== undefined && choroMotif !== undefined);

		// Validate schema compatibility with Motif domain entity
		const parsedMotif = parseMotif(bossaMotif);
		assert.equal(parsedMotif.originalKey, "D");

		// Transpose ii-V-I from D to F (flat key) in Brazilian & International styles
		const inFBr = transposeMotif(bossaMotif, "F", BRAZILIAN_I18N);
		assert.deepEqual(inFBr.chords, ["Gm7", "C7(b9)", "F7M"]);

		const inFIntl = transposeMotif(bossaMotif, "F", INTERNATIONAL_I18N);
		assert.deepEqual(inFIntl.chords, ["Gm7", "C7(b9)", "Fmaj7"]);
		assert.ok(inFIntl.alphaTex.includes('ch "Fmaj7"'));

		// Transpose slash chords (Choro baixaria from D to Eb -> +1 semitone, flat spelling)
		const choroInEb = transposeMotif(choroMotif, "Eb", BRAZILIAN_I18N);
		assert.deepEqual(choroInEb.chords, ["Cm", "G7/B", "Cm/Bb", "F7/A"]);

		// Half-diminished chord formatting difference
		assert.equal(transposeChordSymbol("Em7(b5)", "D", "C", BRAZILIAN_I18N), "Dø");
		assert.equal(transposeChordSymbol("Em7(b5)", "D", "C", INTERNATIONAL_I18N), "Dm7(b5)");

		const practiced = markMotifKeyPracticed(bossaMotif, "Bb");
		assert.ok(practiced.practicedKeys.includes("Bb"));

		let loop = createBackingLoopState({ cycleMode: "circle-of-fifths", startKey: "D", bpm: 104 });
		loop = toggleBackingLoop(loop, bossaMotif, "D");
		assert.equal(loop.playing, true);
		assert.equal(loop.currentKey, "D");

		loop = advanceBackingLoopKey(loop);
		assert.equal(loop.currentKey, "A");
		assert.equal(loop.completedLoops, 1);

		loop = toggleBackingLoop(loop, bossaMotif);
		assert.equal(loop.playing, false);
	});
});

describe(
	"Phase 2 Chromium tests: DrillsEarLabView light & dark themes and interactive flows",
	{ skip: BROWSER_SKIP },
	() => {
		let harnessDir = "";
		let page: OpenedPage;

		before(async () => {
			harnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-drills-ear-lab-")));
			await mkdir(join(harnessDir, "src"), { recursive: true });
			await cp(join(TOM_ROOT, "src/domain"), join(harnessDir, "src/domain"), { recursive: true });
			await cp(join(TOM_ROOT, "src/i18n"), join(harnessDir, "src/i18n"), { recursive: true });
			await cp(join(TOM_ROOT, "src/drills"), join(harnessDir, "src/drills"), { recursive: true });
			await mkdir(join(harnessDir, "src/web/theme"), { recursive: true });
			await mkdir(join(harnessDir, "src/web/views"), { recursive: true });

			await cp(join(TOM_ROOT, "src/web/theme/tokens.css"), join(harnessDir, "src/web/theme/tokens.css"));

			await cp(
				join(TOM_ROOT, "src/web/views/DrillsEarLabView.tsx"),
				join(harnessDir, "src/web/views/DrillsEarLabView.tsx"),
			);

			await cp(
				join(TOM_ROOT, "src/web/views/drills-ear-lab.css"),
				join(harnessDir, "src/web/views/drills-ear-lab.css"),
			);

			await writeFile(
				join(harnessDir, "package.json"),
				JSON.stringify(
					{
						name: "tom-drills-ear-test",
						version: "0.1.0",
						private: true,
						type: "module",
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(join(harnessDir, "README.md"), "# Tom Drills & Ear Lab Test Harness\n", "utf8");

			await writeFile(
				join(harnessDir, "plugin.json"),
				JSON.stringify(
					{
						name: "pedroklein.tom-drills-ear-test",
						version: "0.1.0",
						title: "Tom Drills & Ear Lab Test",
						description: "Browser test harness for DrillsEarLabView",
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(
				join(harnessDir, "plugin.ts"),
				`import { plugin } from "@earendil-works/pi-roam/v1";
export const testPlugin = plugin("pedroklein.tom-drills-ear-test");
`,
				"utf8",
			);

			await writeFile(
				join(harnessDir, "web.tsx"),
				`import type { JSX } from "react";
import { useState } from "react";
import { Translations, defineFacet } from "@earendil-works/pi-roam/v1";
import { MenuBookIcon, appView } from "@earendil-works/pi-roam/v1/web";
import { testPlugin } from "./plugin.ts";
import "./src/web/theme/tokens.css";
import {
	createDefaultByEarSnippets,
	createDefaultTechniqueDrill,
	createDefaultVocabularyMotifs,
} from "./src/drills/index.ts";
import { DrillsEarLabView } from "./src/web/views/DrillsEarLabView.tsx";

const DrillsTestApp = testPlugin.app("app");
const testMessages = testPlugin.messages({ en: { app: "Tom Drills & Ear Test" } });

function DrillsHarness(): JSX.Element {
	const [theme, setTheme] = useState<"light" | "dark">("light");

	return (
		<div className="tom-root" data-tom-theme={theme} style={{ padding: "16px", overflow: "auto" }}>
			<div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "10px" }}>
				<button
					type="button"
					className="tom-btn small"
					data-tom-theme-toggle="true"
					onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
				>
					Theme: {theme}
				</button>
			</div>
			<DrillsEarLabView
				initialDrill={createDefaultTechniqueDrill()}
				initialMotifs={createDefaultVocabularyMotifs()}
				initialSnippets={createDefaultByEarSnippets()}
			/>
		</div>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: DrillsTestApp,
		title: testMessages.message("app"),
		icon: MenuBookIcon,
		component: DrillsHarness,
	});

	self.contribute(Translations, testMessages.translations);
});
`,
				"utf8",
			);

			page = await openPage(
				{
					plugins: [harnessDir],
					as: owner,
					viewport: DESKTOP,
				},
				context,
			);

			await page.open("/?app=pedroklein.tom-drills-ear-test.app");
		});

		after(async () => {
			await page.close(context);

			if (harnessDir.length > 0) {
				await rm(harnessDir, { recursive: true, force: true });
			}
		});

		it("renders in light & dark Bossa Studio themes and advances the 12-key cycle & Auto BPM tempo ladder", async () => {
			await page.browser.wait(`document.querySelector('[data-tom-view="drills-ear-lab"]') !== null`);

			// Light theme Papel Pólen (#f8f4ec -> rgb(248, 244, 236))
			const lightBg = await page.browser.evaluate<string>(
				`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
			);

			assert.equal(lightBg, "rgb(248, 244, 236)");

			// Toggle to Dark theme Jacarandá Night (#141210 -> rgb(20, 18, 16))
			await page.browser.click('[data-tom-theme-toggle="true"]');
			await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);

			const darkBg = await page.browser.evaluate<string>(
				`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
			);

			assert.equal(darkBg, "rgb(20, 18, 16)");

			// Toggle back to light
			await page.browser.click('[data-tom-theme-toggle="true"]');
			await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "light"`);

			// Verify initial tempo ladder state (4/5 clean at 92 BPM) and advance on 5th clean rep -> 100 BPM
			const initialLadder = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-ladder-summary="true"]')?.textContent ?? ""`,
			);

			assert.match(initialLadder, /4\/5 clean at 92 BPM/);

			const initialBarCount = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-rep-bar]').length`,
			);

			assert.equal(initialBarCount, 7);

			await page.browser.click('[data-tom-drill-log-clean="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-ladder-summary="true"]')?.textContent?.includes("0/5 clean at 100 BPM") === true`,
			);

			const nextBarCount = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-rep-bar]').length`,
			);

			assert.equal(nextBarCount, 8);

			// Mark active key D as held -> 5/12 held and active key moves to A
			await page.browser.click('[data-tom-drill-toggle-key="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-key-cycle-summary="true"]')?.textContent?.includes("5/12 held") === true`,
			);

			// Reset tempo ladder -> back to 76 BPM
			await page.browser.click('[data-tom-drill-reset="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-ladder-summary="true"]')?.textContent?.includes("0/5 clean at 76 BPM") === true`,
			);

			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});

		it("answers functional and EQ-frequency ear training prompts and updates accuracy stats", async () => {
			// Play functional cadence & prompt
			await page.browser.click('[data-tom-ear-play="true"]');

			// Answer the correct functional chord-quality option
			await page.browser.click('[data-tom-ear-correct="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-ear-feedback="true"]')?.getAttribute("data-tom-ear-result") === "correct"`,
			);

			const accuracyAfterFirst = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-ear-accuracy="true"]')?.textContent ?? ""`,
			);

			assert.match(accuracyAfterFirst, /100% accuracy/);

			// Switch to EQ Frequency mode, play A/B EQ, and answer the correct ISO band
			await page.browser.click('[data-tom-ear-mode="eq-frequency"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-ear-mode="eq-frequency"]')?.getAttribute("aria-pressed") === "true"`,
			);

			await page.browser.click('[data-tom-ear-play="true"]');
			await page.browser.click('[data-tom-ear-correct="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-ear-feedback="true"]')?.getAttribute("data-tom-ear-result") === "correct"`,
			);

			const accuracyAfterEq = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-ear-accuracy="true"]')?.textContent ?? ""`,
			);

			assert.match(accuracyAfterEq, /Streak 2/);

			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});

		it("transposes vocabulary motifs across keys, toggles chord style, and cycles backing-loop keys", async () => {
			// Transpose motifs from D to F
			await page.browser.evaluate(`(() => {
			const sel = document.querySelector('[data-tom-vocab-key-select="true"]');
			if (!sel) { throw new Error("missing vocab key select"); }
			sel.value = "F";
			sel.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);

			await page.browser.wait(
				`document.querySelector('[data-tom-motif-progression="bossa-ii-v-i-enclosure"]')?.textContent?.includes("Gm7 → C7(b9) → F7M") === true`,
			);

			// Toggle chord style to International -> Fmaj7
			await page.browser.click('[data-tom-vocab-chord-style="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-motif-progression="bossa-ii-v-i-enclosure"]')?.textContent?.includes("Fmaj7") === true`,
			);

			const alphaTexText = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-motif-alphatex="true"]')?.textContent ?? ""`,
			);

			assert.match(alphaTexText, /Fmaj7/);

			// Start backing loop and advance to next key (F -> C in circle of 5ths)
			await page.browser.click('[data-tom-motif-loop="bossa-ii-v-i-enclosure"]');
			await page.browser.wait(`document.querySelector('[data-tom-backing-loop-bar="true"]') !== null`);

			await page.browser.click('[data-tom-loop-next-key="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-motif-progression="bossa-ii-v-i-enclosure"]')?.textContent?.includes("Dm7 → G7(b9) → Cmaj7") === true`,
			);

			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});
	},
);

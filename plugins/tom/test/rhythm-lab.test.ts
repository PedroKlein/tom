import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { parseRhythmPattern } from "../src/domain/index.ts";
import {
	cellStateToSymbol,
	classifyTimingOffset,
	computeMetronomeEvents,
	createDefaultMetronomeConfig,
	createInstrumentLanes,
	cycleCellState,
	cycleGridCell,
	describeStepPosition,
	detectAudioOnset,
	evaluateOnset,
	formatStepPattern,
	fromRhythmPattern,
	getActiveStepTargets,
	getCycleDurationMs,
	getTotalSteps,
	parseMidiNoteOn,
	parseStepPattern,
	resizeGridSubdivision,
	stepDurationMs,
	stepsPerBeat,
	stepToTimeMs,
	symbolToCellState,
	TimingTracker,
	toRhythmPattern,
} from "../src/rhythm/index.ts";

function steps(pattern: string): (0 | 1 | 2)[] {
	return Array.from(pattern.replaceAll(/[ |]/gu, ""), (ch) => {
		if (ch === ".") {
			return 0;
		}

		return ch === ">" ? 2 : 1;
	});
}

const BATIDA = parseRhythmPattern({
	id: "batida-study",
	name: "My batida",
	meter: "4/4",
	subdivision: "sixteenth",
	bars: 2,
	bpmRange: { min: 76, max: 108 },
	lanes: [
		{ id: "p", label: "Thumb (p)", role: "thumb", steps: steps("o... ..o. o... ..o. | o... ..o. o... ..o.") },
		{ id: "ima", label: "Fingers (i-m-a)", role: "chord", steps: steps("..>. .o.. ..o. .>.. | ..>. .o.. ..o. .>..") },
	],
	genreIds: ["bossa-nova"],
	createdAt: "2026-06-01T10:00:00.000Z",
	updatedAt: "2026-06-01T10:00:00.000Z",
});

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

describe("Phase 2.4 unit tests: Rhythm Lab subdivision grid & presets", () => {
	it("computes 16th-note and triplet grid timing, step positions, and cell cycling", () => {
		assert.equal(stepsPerBeat("eighth"), 2);
		assert.equal(stepsPerBeat("sixteenth"), 4);
		assert.equal(stepsPerBeat("triplet"), 3);

		assert.equal(getTotalSteps("4/4", "sixteenth", 2), 32);
		assert.equal(getTotalSteps("4/4", "triplet", 2), 24);
		assert.equal(getTotalSteps("2/4", "sixteenth", 2), 16);

		// At 120 BPM, 1 beat = 500ms => 16th = 125ms, triplet = 166.666...ms
		assert.equal(stepDurationMs(120, "sixteenth"), 125);
		assert.ok(Math.abs(stepDurationMs(120, "triplet") - 500 / 3) < 0.01);
		assert.equal(stepToTimeMs(4, 120, "sixteenth"), 500);
		assert.ok(Math.abs(stepToTimeMs(3, 120, "triplet") - 500) < 0.01);

		const step12 = describeStepPosition(11, "4/4", "sixteenth");
		assert.equal(step12.bar, 1);
		assert.equal(step12.beat, 3);
		assert.equal(step12.label, "a");
		assert.equal(step12.isBeat, false);

		const bar2Start = describeStepPosition(16, "4/4", "sixteenth");
		assert.equal(bar2Start.bar, 2);
		assert.equal(bar2Start.beat, 1);
		assert.equal(bar2Start.isBarStart, true);

		// Cell cycling: . -> o -> > -> x -> .
		assert.equal(cycleCellState("rest"), "hit");
		assert.equal(cycleCellState("hit"), "accent");
		assert.equal(cycleCellState("accent"), "ghost");
		assert.equal(cycleCellState("ghost"), "rest");
		assert.equal(cellStateToSymbol("accent"), ">");
		assert.equal(symbolToCellState("x"), "ghost");

		const parsed = parseStepPattern("o..> | .x..");
		assert.equal(formatStepPattern(parsed), "o..>.x..");
	});

	it("provides Guitar, Piano, and Percussion multi-lane presets and round-trips a library RhythmPattern", () => {
		assert.equal(createInstrumentLanes("guitar", 32).length, 2);
		assert.equal(createInstrumentLanes("piano", 24).length, 2);
		assert.equal(createInstrumentLanes("percussion", 16).length, 3);

		const bossa = fromRhythmPattern(BATIDA);
		assert.equal(bossa.defaultBpm, 92);
		assert.equal(bossa.lanes[0]?.steps.length, 32);
		const timestamps = { createdAt: BATIDA.createdAt, updatedAt: BATIDA.updatedAt };
		assert.deepEqual(toRhythmPattern(bossa, timestamps), BATIDA);

		// Resizing 16th groove to triplet preserves active hit positions proportionally
		const asTriplets = resizeGridSubdivision(bossa, "triplet");
		assert.equal(asTriplets.subdivision, "triplet");
		assert.equal(asTriplets.lanes.at(0)?.steps.length, 24);
		assert.equal(asTriplets.lanes.at(0)?.steps.at(0), "hit");

		// Immutable cell cycle helper
		const cycled = cycleGridCell(bossa, "p", 1);
		assert.equal(bossa.lanes.at(0)?.steps.at(1), "rest");
		assert.equal(cycled.lanes.at(0)?.steps.at(1), "hit");
	});
});

describe("Phase 2.4 unit tests: Smart Metronome deterministic scheduler", () => {
	it("schedules gap-click with 3 audible bars and 1 silent bar", () => {
		const config = createDefaultMetronomeConfig({
			bpm: 120,
			meter: "4/4",
			mode: "gap-click",
			gapPlayBars: 3,
			gapMuteBars: 1,
		});

		const events = computeMetronomeEvents(config, 5);
		assert.equal(events.length, 20);

		const bar3Events = events.filter((e) => e.bar === 3);
		const bar4Events = events.filter((e) => e.bar === 4);
		const bar5Events = events.filter((e) => e.bar === 5);

		assert.ok(bar3Events.every((e) => e.audible));
		assert.ok(bar4Events.every((e) => !e.audible));
		assert.ok(bar5Events.every((e) => e.audible));
		assert.equal(bar5Events[0]?.timeMs, 8000);
	});

	it("schedules off-beat 2&4 and 16th-note e/a timestamps accurately", () => {
		const backbeat = computeMetronomeEvents(
			createDefaultMetronomeConfig({
				bpm: 120,
				meter: "4/4",
				mode: "off-beat",
				offBeatTarget: "2-and-4",
			}),
			1,
		);

		assert.deepEqual(
			backbeat.map((e) => e.timeMs),
			[500, 1500],
		);

		const sixteenthE = computeMetronomeEvents(
			createDefaultMetronomeConfig({
				bpm: 120,
				meter: "4/4",
				mode: "off-beat",
				offBeatTarget: "sixteenth-e",
			}),
			1,
		);

		assert.deepEqual(
			sixteenthE.map((e) => e.timeMs),
			[125, 625, 1125, 1625],
		);

		const sixteenthA = computeMetronomeEvents(
			createDefaultMetronomeConfig({
				bpm: 120,
				meter: "4/4",
				mode: "off-beat",
				offBeatTarget: "sixteenth-a",
			}),
			1,
		);

		assert.deepEqual(
			sixteenthA.map((e) => e.timeMs),
			[375, 875, 1375, 1875],
		);
	});

	it("schedules 3:2 and 4:3 dual-voice polyrhythm timestamps accurately", () => {
		// 120 BPM 4/4 => 1 bar = 2000ms
		const poly32 = computeMetronomeEvents(
			createDefaultMetronomeConfig({
				bpm: 120,
				meter: "4/4",
				mode: "polyrhythm",
				polyrhythmRatio: "3:2",
			}),
			1,
		);

		const primary32 = poly32.filter((e) => e.voice === "poly-primary").map((e) => Math.round(e.timeMs));
		const secondary32 = poly32.filter((e) => e.voice === "poly-secondary").map((e) => Math.round(e.timeMs));

		assert.deepEqual(primary32, [0, 667, 1333]);
		assert.deepEqual(secondary32, [0, 1000]);

		const poly43 = computeMetronomeEvents(
			createDefaultMetronomeConfig({
				bpm: 120,
				meter: "4/4",
				mode: "polyrhythm",
				polyrhythmRatio: "4:3",
			}),
			1,
		);

		const primary43 = poly43.filter((e) => e.voice === "poly-primary").map((e) => Math.round(e.timeMs));
		const secondary43 = poly43.filter((e) => e.voice === "poly-secondary").map((e) => Math.round(e.timeMs));

		assert.deepEqual(primary43, [0, 500, 1000, 1500]);
		assert.deepEqual(secondary43, [0, 667, 1333]);
	});
});

describe("Phase 2.4 unit tests: Millisecond rush/drag timing & onset detection", () => {
	it("classifies pocket, slight rush/drag, and rush/drag zones and handles cycle wrap-around", () => {
		assert.equal(classifyTimingOffset(0), "pocket");
		assert.equal(classifyTimingOffset(-15), "pocket");
		assert.equal(classifyTimingOffset(15), "pocket");
		assert.equal(classifyTimingOffset(-22), "slight-rush");
		assert.equal(classifyTimingOffset(35), "slight-drag");
		assert.equal(classifyTimingOffset(-42), "rush");
		assert.equal(classifyTimingOffset(48), "drag");

		const bossa = fromRhythmPattern(BATIDA);
		const targets = getActiveStepTargets(bossa, 120);
		const cycleMs = getCycleDurationMs(bossa, 120);
		assert.equal(cycleMs, 4000);

		// Onset 8ms before bar 1 beat 1 (3992ms in a 4000ms loop) => -8ms rush (pocket)
		const wrapHit = evaluateOnset(3992, targets, "keyboard", 1, { cycleDurationMs: cycleMs });
		assert.ok(wrapHit !== null);
		assert.equal(wrapHit.target.stepIndex, 0);
		assert.equal(wrapHit.deltaMs, -8);
		assert.equal(wrapHit.zone, "pocket");

		// Onset 22ms late on beat 1 => +22ms slight-drag
		const lateHit = evaluateOnset(22, targets, "midi", 2, { cycleDurationMs: cycleMs });
		assert.ok(lateHit !== null);
		assert.equal(lateHit.deltaMs, 22);
		assert.equal(lateHit.zone, "slight-drag");
	});

	it("tracks mean offset, std-dev, pocket %, and rolling 12-take curve", () => {
		const tracker = new TimingTracker();

		const targets = [
			{ timeMs: 0, stepIndex: 0, bar: 1, beat: 1, label: "Bar 1 · 1" },
			{ timeMs: 500, stepIndex: 4, bar: 1, beat: 2, label: "Bar 1 · 2" },
			{ timeMs: 1000, stepIndex: 8, bar: 1, beat: 3, label: "Bar 1 · 3" },
			{ timeMs: 1500, stepIndex: 12, bar: 1, beat: 4, label: "Bar 1 · 4" },
		];

		// 14 takes => rolling curve keeps only latest 12 takes (3..14)
		for (let take = 1; take <= 14; take += 1) {
			tracker.resetCurrentTake();
			const offset = 16 - take;
			tracker.recordOnset(offset, targets, "keyboard", { cycleDurationMs: 2000 });
			tracker.recordOnset(500 + offset, targets, "keyboard", { cycleDurationMs: 2000 });
			tracker.commitTake();
		}

		const stats = tracker.getStats();
		assert.equal(stats.takeCurve.length, 12);
		assert.equal(stats.takeCurve[0]?.takeNumber, 3);
		assert.equal(stats.takeCurve[11]?.takeNumber, 14);
		assert.equal(stats.meanOffsetMs, 2);
		assert.equal(stats.stdDevMs, 0);
		assert.equal(stats.pocketPercent, 100);
	});

	it("detects audio RMS/flux onsets and parses Web MIDI note-on messages", () => {
		const silence = new Float32Array(256).fill(0.001);
		const quietRes = detectAudioOnset(silence, 0.001);
		assert.equal(quietRes.detected, false);

		const transient = new Float32Array(256).fill(0.25);
		const hitRes = detectAudioOnset(transient, quietRes.rms);
		assert.equal(hitRes.detected, true);
		assert.ok(hitRes.flux > 0.2);

		// Sustained loud signal should not re-trigger onset
		const sustained = detectAudioOnset(transient, hitRes.rms);
		assert.equal(sustained.detected, false);

		assert.deepEqual(parseMidiNoteOn(new Uint8Array([0x90, 60, 100])), { note: 60, velocity: 100 });
		assert.equal(parseMidiNoteOn(new Uint8Array([0x90, 60, 0])), null);
		assert.equal(parseMidiNoteOn(new Uint8Array([0x80, 60, 64])), null);
	});
});

describe(
	"Phase 2.4 Chromium tests: RhythmLabView light/dark, grid edits, smart metronome & timing curve",
	{
		skip: BROWSER_SKIP,
	},
	() => {
		let harnessDir = "";
		let page: OpenedPage;

		before(async () => {
			harnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-rhythm-lab-harness-")));
			await cp(join(TOM_ROOT, "src"), join(harnessDir, "src"), { recursive: true });

			await writeFile(
				join(harnessDir, "package.json"),
				JSON.stringify(
					{
						name: "tom-rhythm-lab-test",
						version: "0.1.0",
						private: true,
						type: "module",
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(join(harnessDir, "README.md"), "# Tom Rhythm Lab Test Harness\n", "utf8");

			await writeFile(
				join(harnessDir, "plugin.json"),
				JSON.stringify(
					{
						name: "pedroklein.tom-rhythm-lab-test",
						version: "0.1.0",
						title: "Tom Rhythm Lab Test",
						description: "Test harness for RhythmLabView",
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(
				join(harnessDir, "plugin.ts"),
				`import { plugin } from "@earendil-works/pi-roam/v1";
export const testPlugin = plugin("pedroklein.tom-rhythm-lab-test");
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
import { RhythmLabView } from "./src/web/views/RhythmLabView.tsx";
import { parseRhythmPattern } from "./src/domain/index.ts";
const PATTERN = parseRhythmPattern(${JSON.stringify(BATIDA)});

const RhythmTestApp = testPlugin.app("app");
const testMessages = testPlugin.messages({ en: { app: "Tom Rhythm Lab Test" } });

function RhythmHarness(): JSX.Element {
	const [theme, setTheme] = useState<"light" | "dark">("light");
	const [empty, setEmpty] = useState(new URLSearchParams(location.search).has("empty"));
	const g = globalThis as { __TOM_SAVED?: unknown[]; __TOM_ASKED?: number; __TOM_TOPIC?: string };
	const nowMs = (): number => {
		const override = (globalThis as { __TOM_TEST_NOW_MS?: number }).__TOM_TEST_NOW_MS;
		return typeof override === "number" ? override : performance.now();
	};

	return (
		<div className="tom-root" data-tom-theme={theme} style={{ padding: "16px", overflow: "auto" }}>
			<div style={{ display: "flex", gap: "8px", marginBottom: "12px" }}>
				<button type="button" data-test-theme="light" onClick={() => setTheme("light")}>Light</button>
				<button type="button" data-test-theme="dark" onClick={() => setTheme("dark")}>Dark</button>
			</div>
			<button type="button" data-test-empty="true" onClick={() => setEmpty(true)}>Empty</button>
			<RhythmLabView
				key={empty ? "empty" : "loaded"}
				nowMs={nowMs}
				libraryPatterns={[{ studyId: "batida-study", revision: "rev-1", title: "My batida", topicId: "bossa", pattern: PATTERN }]}
				{...(empty ? {} : { initialStudyId: "batida-study" })}
				onAskTom={() => { g.__TOM_ASKED = (g.__TOM_ASKED ?? 0) + 1; }}
				onOpenTopic={(topicId) => { g.__TOM_TOPIC = topicId; }}
				onSavePattern={async (studyId, revision, pattern) => { (g.__TOM_SAVED ??= []).push({ studyId, revision, pattern }); }}
			/>
		</div>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: RhythmTestApp,
		title: testMessages.message("app"),
		icon: MenuBookIcon,
		component: RhythmHarness,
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

			await page.open("/?app=pedroklein.tom-rhythm-lab-test.app");
		});

		after(async () => {
			await page.close(context);

			if (harnessDir.length > 0) {
				await rm(harnessDir, { recursive: true, force: true });
			}
		});

		it("renders Bossa Nova 32-step grid in light & dark themes, toggles cell states, and switches metronome modes", async () => {
			await page.browser.wait(`document.querySelector('[data-tom-rhythm-lab="true"]') !== null`);

			// Verify Light theme Papel Pólen (#f8f4ec)
			const lightBg = await page.browser.evaluate<string>(
				`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
			);

			assert.equal(lightBg, "rgb(248, 244, 236)");

			// Verify 32 steps on Thumb (p) and Fingers (i-m-a) lanes
			const thumbCells = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-lane="p"] [data-tom-grid-cell]').length`,
			);

			const imaCells = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-lane="ima"] [data-tom-grid-cell]').length`,
			);

			assert.equal(thumbCells, 32);
			assert.equal(imaCells, 32);

			// Click rest cell p:1 to cycle rest -> hit -> accent -> ghost
			const cellSelector = '[data-tom-grid-cell="p:1"]';

			const initialState = await page.browser.evaluate<string>(
				`document.querySelector('${cellSelector}')?.getAttribute("data-tom-cell-state") ?? ""`,
			);

			assert.equal(initialState, "rest");

			await page.browser.click(cellSelector);

			await page.browser.wait(
				`document.querySelector('${cellSelector}')?.getAttribute("data-tom-cell-state") === "hit"`,
			);

			await page.browser.click(cellSelector);

			await page.browser.wait(
				`document.querySelector('${cellSelector}')?.getAttribute("data-tom-cell-state") === "accent"`,
			);

			await page.browser.click(cellSelector);

			await page.browser.wait(
				`document.querySelector('${cellSelector}')?.getAttribute("data-tom-cell-state") === "ghost"`,
			);

			await page.browser.click('[data-tom-save-pattern="true"]');
			await page.browser.wait(`(globalThis.__TOM_SAVED ?? []).length === 1`);

			const saved = await page.browser.evaluate<{
				studyId: string;
				revision: string;
				pattern: { lanes: { steps: number[] }[]; createdAt: string };
			}>(`globalThis.__TOM_SAVED[0]`);

			assert.equal(saved.studyId, "batida-study");
			assert.equal(saved.revision, "rev-1");
			assert.equal(saved.pattern.lanes[0]?.steps[1], 1);
			assert.equal(saved.pattern.createdAt, BATIDA.createdAt);
			await page.browser.wait(`document.querySelector('[data-tom-save-pattern="true"]')?.disabled === true`);

			assert.equal(
				await page.browser.evaluate<string>(
					`document.querySelector('[data-tom-source-path="true"]')?.textContent ?? ""`,
				),
				"studies/batida-study/rev-1/rhythm-pattern.json",
			);

			await page.browser.click('[data-tom-open-topic="true"]');
			assert.equal(await page.browser.evaluate<string>(`globalThis.__TOM_TOPIC ?? ""`), "bossa");

			// Switch Smart Metronome modes: Gap-click -> Off-beat -> Polyrhythm 4:3
			await page.browser.click('[data-tom-metro-mode="gap-click"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-metro-mode="gap-click"]')?.getAttribute("aria-pressed") === "true"`,
			);

			await page.browser.click('[data-tom-metro-mode="off-beat"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-metro-mode="off-beat"]')?.getAttribute("aria-pressed") === "true"`,
			);

			await page.browser.click('[data-tom-poly-ratio="4:3"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-metro-mode="polyrhythm"]')?.getAttribute("aria-pressed") === "true"`,
			);

			assert.equal(
				await page.browser.evaluate<boolean>(
					`document.querySelector('[data-tom-save-pattern="true"]')?.disabled === true`,
				),
				true,
			);

			// Switch to Dark theme Jacarandá Night (#141210)
			await page.browser.click('[data-test-theme="dark"]');

			await page.browser.wait(
				`getComputedStyle(document.querySelector('.tom-root')).backgroundColor === "rgb(20, 18, 16)"`,
			);

			// Switch back to Light theme
			await page.browser.click('[data-test-theme="light"]');

			await page.browser.wait(
				`getComputedStyle(document.querySelector('.tom-root')).backgroundColor === "rgb(248, 244, 236)"`,
			);

			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});

		it("starts with an empty timing curve, evaluates timed keyboard Space taps into live ms feedback, and plots takes", async () => {
			await page.browser.wait(`document.querySelector('[data-tom-offset-curve="true"]') !== null`);
			await page.browser.wait(`document.querySelector('[data-tom-curve-empty="true"]') !== null`);

			const initialCurvePoints = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-offset-curve="true"] [data-tom-curve-point]').length`,
			);

			assert.equal(initialCurvePoints, 0);

			// At 92 BPM (Bossa Nova batida), 16th step = 60000 / 92 / 4 = 163.043478ms
			// Active targets include step 0 (0ms), step 2 (326.087ms), step 5 (815.217ms), step 6 (978.261ms)
			await page.browser.evaluate(`(() => {
			const dispatchSpace = (ts) => {
				globalThis.__TOM_TEST_NOW_MS = ts;
				globalThis.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }));
			};
			// First tap anchors t=1000ms (0ms delta on step 0)
			dispatchSpace(1000);
			// Second tap: 24ms late on step 2 (1000 + 326.087 + 24 = 1350.087) -> slight-drag
			dispatchSpace(1350.1);
			// Third tap: 20ms late on step 5 (1000 + 815.217 + 20 = 1835.217) -> slight-drag
			dispatchSpace(1835.2);
		})()`);

			await page.browser.wait(`document.querySelector('[data-tom-hit-count="true"]')?.textContent === "3"`);

			const readout = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-timing-readout="true"]')?.textContent ?? ""`,
			);

			assert.match(readout, /^\+\d+ ms$/);

			const rowCount = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-timing-row="true"]').length`,
			);

			assert.equal(rowCount, 3);

			// Verify live SVG curve point 1 updated
			const firstPointMsBeforeSave = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-curve-point="1"]')?.getAttribute("data-tom-curve-ms") ?? ""`,
			);

			assert.ok(
				Number(firstPointMsBeforeSave) > 10,
				`expected live curve point > 10ms, got ${firstPointMsBeforeSave}`,
			);

			// Commit take 1 via Save take button
			await page.browser.click('[data-tom-finish-take="true"]');
			await page.browser.wait(`document.querySelector('[data-tom-hit-count="true"]')?.textContent === "0"`);

			// Record and commit take 2 so polyline connects 2 real takes
			await page.browser.evaluate(`(() => {
			const dispatchSpace = (ts) => {
				globalThis.__TOM_TEST_NOW_MS = ts;
				globalThis.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }));
			};
			dispatchSpace(5000);
			dispatchSpace(5334.1);
		})()`);

			await page.browser.wait(`document.querySelector('[data-tom-hit-count="true"]')?.textContent === "2"`);
			await page.browser.click('[data-tom-finish-take="true"]');
			await page.browser.wait(`document.querySelector('[data-tom-hit-count="true"]')?.textContent === "0"`);

			const curvePointCount = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-offset-curve="true"] [data-tom-curve-point]').length`,
			);

			assert.equal(curvePointCount, 2);

			const polylineExists = await page.browser.evaluate<boolean>(
				`document.querySelector('[data-tom-curve-line="true"]') !== null`,
			);

			assert.equal(polylineExists, true);
			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});

		it("opens empty without presets and asks Tom for a pattern", async () => {
			await page.browser.click('[data-test-empty="true"]');
			await page.browser.wait(`document.querySelector('[data-tom-rhythm-empty="true"]') !== null`);

			assert.equal(
				await page.browser.evaluate<number>(`document.querySelectorAll('[data-tom-grid-cell]').length`),
				0,
			);

			assert.deepEqual(
				await page.browser.evaluate<string[]>(
					`[...document.querySelectorAll('[data-tom-pattern-select="true"] option')].map((o) => o.value)`,
				),
				["", "batida-study"],
			);

			await page.browser.click('[data-tom-ask-pattern="true"]');
			assert.equal(await page.browser.evaluate<number>(`globalThis.__TOM_ASKED ?? 0`), 1);
			assert.deepEqual(page.browser.errors, []);
		});
	},
);

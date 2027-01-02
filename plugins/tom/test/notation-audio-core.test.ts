import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import {
	CANONICAL_STEMS,
	type ExternalMediaHandler,
	FallbackTimeStretchEngine,
	LoopController,
	SpeedRampController,
	StemMixer,
} from "../src/audio/index.ts";
import { createDefaultTomConfig } from "../src/config/index.ts";
import type { FormHarmonicAnalysis, ScoreSyncPoint } from "../src/domain/index.ts";
import type { MusicI18nPreferences } from "../src/i18n/index.ts";
import {
	barBeatToTimeSec,
	barRangeToTimeRange,
	hitTestBarBeat,
	renderScoreSvg,
	timeSecToBarBeat,
} from "../src/notation/index.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const CLASSICAL_GUITAR_ALPHATEX = `\\title "Chega de Saudade" \\artist "Tom Jobim" \\tempo 120
:4 (0.6{rf 1} 5.4{lf 1 rf 2} 6.2{lf 2 rf 3} 5.1{lf 1 rf 4}) { ch "Cmaj7" lyrics "Vai" } 5.4 6.2 5.1 |
:4 (5.6{lf 1 rf 1} 5.4{lf 2 rf 2} 6.3{lf 3 rf 3} 6.2{lf 4 rf 4}) { ch "Bm7(b5)" lyrics "minha" } 5.4 6.3 6.2 |
:4 (0.6{rf 1} 4.4{lf 1 rf 2} 5.3{lf 2 rf 3} 4.2{lf 1 rf 4}) { ch "E7" lyrics "tris-" } 4.4 5.3 4.2 |
:4 (0.5{rf 1} 5.4{lf 2 rf 2} 5.3{lf 3 rf 3} 5.2{lf 4 rf 4}) { ch "Am7" lyrics "teza" } 5.4 5.3 5.2`;

const PIANO_GRAND_STAFF_MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>Wave</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>2</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <harmony><root><root-step>D</root-step></root><kind text="maj7">major-seventh</kind></harmony>
      <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>D</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
    <measure number="2">
      <harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind text="dim7">diminished-seventh</kind></harmony>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>B</step><alter>-1</alter><octave>2</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
  </part>
</score-partwise>`;

const SAMPLE_ANALYSIS: FormHarmonicAnalysis = {
	form: "AABA",
	keyCenter: "C",
	sections: [
		{
			label: "A",
			startBar: 1,
			endBar: 4,
			romanNumerals: ["Imaj7", "viiø7", "V7/vi", "vi7"],
		},
	],
	modulations: [],
	voiceLeading: [],
};

const BRAZILIAN_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "unicode",
};

const INTERNATIONAL_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "international",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

describe("Phase 2.1 unit tests: alphaTab notation engine & sync", () => {
	it("parses and renders alphaTex with classical guitar p-i-m-a/1-4 fingerings, localized chords, and Roman numerals", () => {
		const rendered = renderScoreSvg(CLASSICAL_GUITAR_ALPHATEX, "alphatex", {
			mode: "classical-guitar",
			i18n: BRAZILIAN_I18N,
			analysis: SAMPLE_ANALYSIS,
			width: 780,
		});

		assert.equal(rendered.summary.title, "Chega de Saudade");
		assert.equal(rendered.summary.barCount, 4);
		assert.equal(rendered.summary.tempo, 120);
		assert.ok(rendered.chunks.length > 0, "expected SVG chunks");

		assert.ok(
			rendered.chunks.some((chunk) => chunk.svg.includes("<svg")),
			"expected real SVG markup",
		);

		assert.equal(rendered.barBounds.length, 4);

		const bar1 = rendered.summary.bars[0];
		const bar2 = rendered.summary.bars[1];
		assert.ok(bar1 !== undefined && bar2 !== undefined);
		assert.deepEqual(bar1.chords, ["C7M"]);
		assert.deepEqual(bar2.chords, ["Bø"]);
		assert.deepEqual(bar1.romanNumerals, ["Imaj7"]);
		assert.deepEqual(bar2.romanNumerals, ["viiø7"]);
		assert.deepEqual(bar1.lyrics, ["Vai"]);

		assert.ok(
			bar1.fingerings.some((f) => f.rightHand === "p") &&
				bar1.fingerings.some((f) => f.rightHand === "i") &&
				bar1.fingerings.some((f) => f.leftHand === "1"),
			"expected classical guitar p-i-m-a and 1-4 fingerings",
		);

		const international = renderScoreSvg(CLASSICAL_GUITAR_ALPHATEX, "alphatex", {
			mode: "classical-guitar",
			i18n: INTERNATIONAL_I18N,
		});

		assert.deepEqual(international.summary.bars[0]?.chords, ["Cmaj7"]);
		assert.deepEqual(international.summary.bars[1]?.chords, ["Bm7(b5)"]);

		const firstBarBound = rendered.barBounds[0];
		assert.ok(firstBarBound !== undefined);

		const hit = hitTestBarBeat(
			rendered.barBounds,
			firstBarBound.x + firstBarBound.width * 0.5,
			firstBarBound.y + firstBarBound.height * 0.5,
		);

		assert.equal(hit?.barNumber, 1);
	});

	it("parses and renders MusicXML Grand Staff and supports Focus Mode bar slicing", () => {
		const rendered = renderScoreSvg(PIANO_GRAND_STAFF_MUSICXML, "musicxml", {
			mode: "grand-staff",
			i18n: BRAZILIAN_I18N,
			romanNumeralsByBar: { 1: ["Imaj7"], 2: ["bvi°7"] },
			width: 760,
		});

		assert.equal(rendered.summary.title, "Wave");
		assert.equal(rendered.summary.staffCount, 2);
		assert.equal(rendered.summary.barCount, 2);
		assert.equal(rendered.barBounds.length, 2);
		const xmlBar1 = rendered.summary.bars[0];
		const xmlBar2 = rendered.summary.bars[1];
		assert.ok(xmlBar1 !== undefined && xmlBar2 !== undefined);
		assert.deepEqual(xmlBar1.chords, ["D7M"]);
		assert.deepEqual(xmlBar2.chords, ["B♭°"]);
		assert.deepEqual(xmlBar2.romanNumerals, ["bvi°7"]);

		const sliced = renderScoreSvg(CLASSICAL_GUITAR_ALPHATEX, "alphatex", {
			mode: "classical-guitar",
			focusRange: { startBar: 2, endBar: 3 },
			sliceToFocus: true,
		});

		assert.equal(sliced.visibleStartBar, 2);
		assert.equal(sliced.visibleEndBar, 3);
		assert.equal(sliced.barBounds.length, 2);
	});

	it("maps bars/beats to media timestamps using sync points and tempo fallback", () => {
		const syncPoints: readonly ScoreSyncPoint[] = [
			{ bar: 1, beat: 1, timeSec: 1.0 },
			{ bar: 3, beat: 1, timeSec: 5.0 },
		];

		assert.equal(barBeatToTimeSec(1, 1, syncPoints, 120, 4), 1.0);
		assert.equal(barBeatToTimeSec(2, 1, syncPoints, 120, 4), 3.0);
		assert.equal(barBeatToTimeSec(3, 1, syncPoints, 120, 4), 5.0);

		const range = barRangeToTimeRange(1, 2, syncPoints, 120, 4);
		assert.deepEqual(range, { startSec: 1.0, endSec: 5.0 });

		const pos = timeSecToBarBeat(3.5, syncPoints, 120, 4, 4);
		assert.equal(pos.bar, 2);
		assert.equal(pos.beat, 2);
	});
});

describe("Phase 2.1 unit tests: LoopController, SpeedRampController & StemMixer", () => {
	it("manages bar-snapped A-B loops, Focus Mode clips, and wrap-around checks", () => {
		const controller = new LoopController({ totalBars: 16, tempoBpm: 120, beatsPerBar: 4 });
		const loop = controller.setLoop(16, 13);
		assert.equal(loop.startBar, 13);
		assert.equal(loop.endBar, 16);
		assert.equal(loop.startSec, 24);
		assert.equal(loop.endSec, 32);
		assert.equal(loop.enabled, true);

		assert.deepEqual(controller.checkLoopWrap(31.5), { wrapped: false, nextTimeSec: 31.5 });
		assert.deepEqual(controller.checkLoopWrap(32.1), { wrapped: true, nextTimeSec: 24 });

		const clip = controller.saveClip({ label: "Bridge turn", startBar: 5, endBar: 8, targetBpm: 118 });
		assert.equal(controller.getClips().length, 1);

		const selected = controller.selectClip(clip.id);
		assert.equal(selected?.id, clip.id);
		assert.equal(controller.getActiveClip()?.label, "Bridge turn");
		assert.equal(controller.getLoop()?.startBar, 5);
		assert.equal(controller.getLoop()?.endBar, 8);

		assert.equal(controller.deleteClip(clip.id), true);
		assert.equal(controller.getActiveClip(), null);
		assert.equal(controller.getClips().length, 0);
	});

	it("progresses SpeedRampController on clean loop passes, resets on dirty pass, and caps at target", () => {
		const ramp = new SpeedRampController({
			enabled: true,
			startPercent: 75,
			targetPercent: 85,
			stepPercent: 5,
			passesPerStep: 2,
		});

		assert.equal(ramp.getPlaybackRate(), 0.75);

		const p1 = ramp.recordLoopPass(true);
		assert.equal(p1.stepped, false);
		assert.equal(p1.state.cleanPassesInStep, 1);

		const dirty = ramp.recordLoopPass(false);
		assert.equal(dirty.stepped, false);
		assert.equal(dirty.state.cleanPassesInStep, 0);

		ramp.recordLoopPass(true);
		const p2 = ramp.recordLoopPass(true);
		assert.equal(p2.stepped, true);
		assert.equal(p2.state.currentPercent, 80);
		assert.equal(p2.playbackRate, 0.8);

		ramp.recordLoopPass(true);
		const p3 = ramp.recordLoopPass(true);
		assert.equal(p3.stepped, true);
		assert.equal(p3.state.currentPercent, 85);
		assert.equal(p3.state.reachedTarget, true);

		const extra = ramp.recordLoopPass(true);
		assert.equal(extra.stepped, false);
		assert.equal(extra.state.currentPercent, 85);
	});

	it("controls 6 canonical stems, mute/solo matrix, vocal presets, stretch bounds, and external media sync", () => {
		const engine = new FallbackTimeStretchEngine();
		const mixer = new StemMixer({ engine, durationSec: 120 });

		const initial = mixer.getSnapshot();

		assert.deepEqual(
			initial.stems.map((s) => s.id),
			[...CANONICAL_STEMS],
		);

		assert.equal(initial.backend, "fallback");

		// Solo guitar -> only guitar outputs gain
		mixer.toggleSolo("guitar");
		let snap = mixer.getSnapshot();
		assert.equal(snap.effectiveGains.guitar, 1);
		assert.equal(snap.effectiveGains.vocals, 0);
		assert.equal(snap.effectiveGains.drums, 0);
		assert.equal(engine.getStemGain("guitar"), 1);
		assert.equal(engine.getStemGain("drums"), 0);

		// Clear solo, apply vocal 25% guide preset
		mixer.toggleSolo("guitar");
		mixer.applyVocalPreset("guide-25");
		snap = mixer.getSnapshot();
		assert.equal(snap.vocalPreset, "guide-25");
		assert.equal(snap.effectiveGains.vocals, 0.25);

		mixer.applyVocalPreset("mute");
		assert.equal(mixer.getSnapshot().vocalPreset, "mute");
		assert.equal(mixer.getSnapshot().effectiveGains.vocals, 0);

		mixer.applyVocalPreset("full");
		assert.equal(mixer.getSnapshot().vocalPreset, "full");
		assert.equal(mixer.getSnapshot().effectiveGains.vocals, 1);

		// Clamping bounds: rate [0.5, 1.5], transpose [-12, +12], gain [0, 100]
		mixer.setPlaybackRate(0.2);
		assert.equal(mixer.getSnapshot().rate, 0.5);
		mixer.setPlaybackRate(2.5);
		assert.equal(mixer.getSnapshot().rate, 1.5);

		mixer.setTranspose(-24);
		assert.equal(mixer.getSnapshot().semitones, -12);
		mixer.setTranspose(19);
		assert.equal(mixer.getSnapshot().semitones, 12);

		mixer.setFormantSafe(true);
		assert.equal(engine.getParams().formantSafe, true);

		// External media sync hook
		const events: string[] = [];

		const external: ExternalMediaHandler = {
			backingTrackDuration: 0,
			playbackRate: 1,
			masterVolume: 1,
			play() {
				events.push("play");
			},
			pause() {
				events.push("pause");
			},
			seekTo(sec) {
				events.push(`seek:${String(sec)}`);
			},
		};

		mixer.attachExternalMedia(external);
		mixer.setPlaybackRate(0.85);
		assert.equal(external.playbackRate, 0.85);
		mixer.seek(12.5);
		mixer.play();
		mixer.pause();
		assert.deepEqual(events, ["seek:12.5", "seek:12.5", "play", "pause"]);

		mixer.dispose();
	});
});

describe("Phase 2.1 Chromium browser tests: ScoreCanvas & StemMixerBar", { skip: BROWSER_SKIP }, () => {
	let harnessDir = "";
	let page: OpenedPage;

	before(async () => {
		harnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-stage-harness-")));
		await cp(join(TOM_ROOT, "src"), join(harnessDir, "src"), { recursive: true });
		await mkdir(join(harnessDir, "node_modules/@coderline"), { recursive: true });

		await cp(
			join(TOM_ROOT, "node_modules/@coderline/alphatab"),
			join(harnessDir, "node_modules/@coderline/alphatab"),
			{ recursive: true },
		);

		await cp(
			join(TOM_ROOT, "node_modules/signalsmith-stretch"),
			join(harnessDir, "node_modules/signalsmith-stretch"),
			{ recursive: true },
		);

		await writeFile(
			join(harnessDir, "package.json"),
			JSON.stringify(
				{
					name: "tom-stage-test",
					version: "0.1.0",
					private: true,
					type: "module",
					dependencies: {
						"@coderline/alphatab": "*",
						"signalsmith-stretch": "*",
					},
				},
				null,
				2,
			),
			"utf8",
		);

		await writeFile(join(harnessDir, "README.md"), "# Tom Stage Test Harness\n", "utf8");

		await writeFile(
			join(harnessDir, "plugin.json"),
			JSON.stringify(
				{
					name: "pedroklein.tom-stage-test",
					version: "0.1.0",
					title: "Tom Stage Test",
					description: "Test harness for Tom Stage shared components",
				},
				null,
				2,
			),
			"utf8",
		);

		await writeFile(
			join(harnessDir, "plugin.ts"),
			`import { plugin } from "@earendil-works/pi-roam/v1";
export const testPlugin = plugin("pedroklein.tom-stage-test");
`,
			"utf8",
		);

		await writeFile(
			join(harnessDir, "web.tsx"),
			`import type { JSX } from "react";
import { useMemo, useState } from "react";
import { Translations, defineFacet } from "@earendil-works/pi-roam/v1";
import { MenuBookIcon, appView } from "@earendil-works/pi-roam/v1/web";
import { testPlugin } from "./plugin.ts";
import { ScoreCanvas, StageTransport, StemMixerBar } from "./src/web/stage/index.ts";
import { useStageLoop } from "./src/web/stage/useStageLoop.ts";
import type { TomTranslator } from "./src/web/i18n.ts";
import { SpeedRampController, StemMixer } from "./src/audio/index.ts";

const StageTestApp = testPlugin.app("app");
const testMessages = testPlugin.messages({ en: { app: "Tom Stage Test" } });
const ALPHATEX = ${JSON.stringify(CLASSICAL_GUITAR_ALPHATEX)};
const MUSICXML = ${JSON.stringify(PIANO_GRAND_STAFF_MUSICXML)};
const ANALYSIS = ${JSON.stringify(SAMPLE_ANALYSIS)};
const I18N = ${JSON.stringify(BRAZILIAN_I18N)};
const TRANSLATOR: TomTranslator = {
	locale: "en",
	i18n: ${JSON.stringify(createDefaultTomConfig().i18n)},
	t: (key) => key,
	chord: (raw) => raw,
	chordLine: (line) => line,
	keyLabel: (key) => key,
	term: (term) => term,
};

function StageHarness(): JSX.Element {
	const [format, setFormat] = useState<"alphatex" | "musicxml">("alphatex");
	const [lastJump, setLastJump] = useState<string>("none");
	const [lastLoop, setLastLoop] = useState<string>("none");
	const [loopRange, setLoopRange] = useState<{ readonly startBar: number; readonly endBar: number } | null>(null);
	const mixer = useMemo(() => new StemMixer({ durationSec: 96 }), []);
	const speedRamp = useMemo(
		() => new SpeedRampController({ enabled: false, startPercent: 75, targetPercent: 90, stepPercent: 5, passesPerStep: 2 }),
		[],
	);
	const loop = useStageLoop(mixer, [], (sec) => mixer.seek(sec));

	return (
		<div className="tom-root" data-tom-theme="light" style={{ padding: "16px", overflow: "auto" }}>
			<div style={{ display: "flex", gap: "8px", marginBottom: "12px" }}>
				<button type="button" data-test-switch="alphatex" onClick={() => setFormat("alphatex")}>alphaTex</button>
				<button type="button" data-test-switch="musicxml" onClick={() => setFormat("musicxml")}>MusicXML</button>
				<span data-test-last-jump="true">{lastJump}</span>
				<span data-test-last-loop="true">{lastLoop}</span>
			</div>

			<ScoreCanvas
				source={format === "alphatex" ? ALPHATEX : MUSICXML}
				format={format}
				translator={TRANSLATOR}
				mode={format === "alphatex" ? "classical-guitar" : "grand-staff"}
				i18n={I18N}
				analysis={format === "alphatex" ? ANALYSIS : undefined}
				romanNumeralsByBar={format === "musicxml" ? { 1: ["Imaj7"], 2: ["bvi°7"] } : undefined}
				currentTimeSec={2.4}
				loopRange={loopRange}
				focusClip={format === "musicxml" ? { id: "c1", label: "Intro", startBar: 1, endBar: 2 } : null}
				speedRampSummary="Speed ramp 75% → 90% · Rep 1 of 2"
				onBarJump={(target) => setLastJump(\`\${target.bar}:\${target.beat}:\${target.timeSec}\`)}
				onLoopSelect={(sel) => {
					setLoopRange({ startBar: sel.startBar, endBar: sel.endBar });
					setLastLoop(\`\${sel.startBar}-\${sel.endBar}\`);
				}}
			/>

			<div style={{ marginTop: "16px", maxWidth: "440px" }}>
				<StemMixerBar mixer={mixer} stemsAvailable />
				<div>
				<StageTransport
					mixer={mixer}
					translator={TRANSLATOR}
					media="synth"
					loaded
					currentTimeSec={0}
					durationSec={96}
					sections={[]}
					loop={loop}
					speedRamp={speedRamp}
					onSeek={(sec) => mixer.seek(sec)}
				/>
				</div>
			</div>
		</div>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: StageTestApp,
		title: testMessages.message("app"),
		icon: MenuBookIcon,
		component: StageHarness,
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

		await page.open("/?app=pedroklein.tom-stage-test.app");
	});

	after(async () => {
		await page.close(context);

		if (harnessDir.length > 0) {
			await rm(harnessDir, { recursive: true, force: true });
		}
	});

	it("renders real alphaTex and MusicXML SVG notation, toggles layers live, and handles click-to-jump and drag-to-loop", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-score-svg-host="true"] svg') !== null`);

		const svgCount = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-tom-score-svg-host="true"] svg').length`,
		);

		assert.ok(svgCount > 0, "expected rendered alphaTab SVG elements");

		// Brazilian chords & Roman numerals visible in harmony overlay
		const harmonyText = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-harmony-overlay="true"]')?.textContent ?? ""`,
		);

		assert.match(harmonyText, /C7M/);
		assert.match(harmonyText, /Imaj7/);

		// Toggle Roman numerals layer OFF -> roman numerals disappear
		await page.browser.click('[data-tom-layer-toggle="romanNumerals"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-layer-toggle="romanNumerals"]')?.getAttribute("aria-pressed") === "false"`,
		);

		const romanCountAfterOff = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-tom-roman-numeral="true"]').length`,
		);

		assert.equal(romanCountAfterOff, 0);

		await page.browser.click('[data-tom-score-view="staff"]');
		await page.browser.wait(`document.querySelector('[data-tom-score-shows="staff"]') !== null`);

		// Click bar 2 -> fires onBarJump
		await page.browser.evaluate(`(() => {
			const bar2 = document.querySelector('[data-tom-bar="2"]');
			if (!bar2) { throw new Error("missing bar 2"); }
			const rect = bar2.getBoundingClientRect();
			bar2.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: rect.left + 8, clientY: rect.top + 8 }));
			bar2.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: rect.left + 8, clientY: rect.top + 8 }));
		})()`);

		await page.browser.wait(
			`(document.querySelector('[data-test-last-jump="true"]')?.textContent ?? "").startsWith("2:")`,
		);

		// Drag from bar 1 to bar 3 -> fires onLoopSelect & renders Focus Loop bracket
		await page.browser.evaluate(`(() => {
			const bar1 = document.querySelector('[data-tom-bar="1"]');
			const bar3 = document.querySelector('[data-tom-bar="3"]');
			if (!bar1 || !bar3) { throw new Error("missing bar 1 or 3"); }
			const r1 = bar1.getBoundingClientRect();
			const r3 = bar3.getBoundingClientRect();
			bar1.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: r1.left + 8, clientY: r1.top + 8 }));
			bar3.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true, clientX: r3.left + 8, clientY: r3.top + 8 }));
			bar3.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: r3.left + 8, clientY: r3.top + 8 }));
		})()`);

		await page.browser.wait(`document.querySelector('[data-test-last-loop="true"]')?.textContent === "1-3"`);

		await page.browser.wait(
			`document.querySelector('[data-tom-focus-bracket="true"]')?.textContent?.includes("Bars 1–3")`,
		);

		// Switch to MusicXML Grand Staff -> renders SVG + Focus Loop bracket for Intro
		await page.browser.click('[data-test-switch="musicxml"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-score-canvas="true"]')?.getAttribute("data-tom-score-format") === "musicxml"`,
		);

		await page.browser.wait(
			`document.querySelector('[data-tom-focus-bracket="true"]')?.textContent?.includes("Intro")`,
		);

		const xmlSvgCount = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-tom-score-svg-host="true"] svg').length`,
		);

		assert.ok(xmlSvgCount > 0, "expected rendered MusicXML Grand Staff SVG");
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("updates StemMixerBar mute, solo, gain and vocal 25% guide preset, and the transport's transpose and speed ramp", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-stem-mixer="true"]') !== null`);

		const stemRows = await page.browser.evaluate<number>(`document.querySelectorAll('[data-tom-stem-row]').length`);
		assert.equal(stemRows, 6);

		// Toggle Mute on piano & Solo on guitar
		await page.browser.click('[data-tom-stem-mute="piano"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-stem-mute="piano"]')?.getAttribute("aria-pressed") === "true"`,
		);

		await page.browser.click('[data-tom-stem-solo="guitar"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-stem-solo="guitar"]')?.getAttribute("aria-pressed") === "true"`,
		);

		// Apply 25% Guide vocal preset -> vocals slider reads 25%
		await page.browser.click('[data-tom-vocal-preset="guide-25"]');
		await page.browser.wait(`document.querySelector('[data-tom-stem-pct="vocals"]')?.textContent === "25%"`);

		assert.equal(
			await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-stem-mixer] :is([data-tom-transport-play], [data-tom-speed-dec], [data-tom-transpose-inc], [data-tom-ramp-toggle])').length`,
			),
			0,
		);

		await page.browser.click('[data-tom-transpose-inc="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-transpose-value="true"]')?.textContent === "+1 st"`);

		// Enable Speed Ramp (75% -> 90%, step 5%, 2 passes) -> speed snaps to 75%, 2 clean passes bump to 80%
		await page.browser.click('[data-tom-ramp-toggle="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-speed-value="true"]')?.textContent === "75%"`);

		await page.browser.click('[data-tom-ramp-pass="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-ramp-status="true"]')?.textContent?.includes("Rep 1/2")`,
		);

		await page.browser.click('[data-tom-ramp-pass="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-speed-value="true"]')?.textContent === "80%"`);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

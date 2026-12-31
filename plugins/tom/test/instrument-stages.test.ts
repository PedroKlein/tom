import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";
import { StemMixer } from "../src/audio/index.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import type { MusicI18nPreferences } from "../src/i18n/index.ts";
import {
	buildPianoKeyboardLayout,
	computeFretboardNote,
	createVideoExternalMediaHandler,
	detectPitchYin,
	evaluateComfortRange,
	GUITAR_STAGE_PRESET,
	GUITAR_TUNINGS,
	getActiveVideoCallout,
	type MidiInputLike,
	MidiWaitController,
	midiToHz,
	PIANO_STAGE_PRESET,
	parseGuitarTuning,
	parseMidiMessage,
	resolveGuitarVoicing,
	transposeChordLine,
	type VideoElementLike,
} from "../src/stages/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const BRAZILIAN_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "unicode",
};

function makeSineWave(hz: number, sampleRate: number, length = 2048): Float32Array {
	const buffer = new Float32Array(length);

	for (let i = 0; i < length; i += 1) {
		buffer[i] = 0.6 * Math.sin((2 * Math.PI * hz * i) / sampleRate);
	}

	return buffer;
}

describe("Guitar Stage domain math: tunings, capo, voicings & video sync", () => {
	it("computes capo- and tuning-aware fretboard MIDI notes and chord intervals", () => {
		const standard = parseGuitarTuning("Standard");
		assert.equal(standard.id, "standard");

		// Low E string (index 0), fret 5, no capo -> A2 (MIDI 45), root of A7(b13)
		const aRoot = computeFretboardNote(0, 5, standard, 0, { rootPitchClass: 9 });
		assert.equal(aRoot.midi, 45);
		assert.equal(aRoot.noteLabel, "A");
		assert.equal(aRoot.intervalLabel, "R");
		assert.equal(aRoot.isRoot, true);

		// Same relative fret 0 with Capo 2 on Standard -> F#2 (MIDI 42)
		const capoNote = computeFretboardNote(0, 0, standard, 2);
		assert.equal(capoNote.physicalFret, 2);
		assert.equal(capoNote.midi, 42);
		assert.equal(capoNote.noteLabel, "F♯");

		// DADGAD open 6th string -> D2 (MIDI 38), open 1st string -> D4 (MIDI 62)
		const dadgad = parseGuitarTuning("DADGAD");
		assert.equal(dadgad.id, "dadgad");
		assert.equal(computeFretboardNote(0, 0, dadgad, 0).midi, 38);
		assert.equal(computeFretboardNote(5, 0, dadgad, 0).midi, 62);
	});

	it("resolves localized chord voicings and adapts to capo and alternate tunings", () => {
		const voicing = resolveGuitarVoicing("Cmaj7", GUITAR_TUNINGS.standard, 0, BRAZILIAN_I18N);
		assert.equal(voicing.formattedChord, "C7M");
		assert.equal(voicing.voicingCode, "x 3 5 4 5 3");

		const bossaA7 = resolveGuitarVoicing("A7(b13)", GUITAR_TUNINGS.standard, 0, BRAZILIAN_I18N);
		assert.equal(bossaA7.voicingCode, "5 x 5 6 6 x");
		assert.equal(bossaA7.intervals[0], "R");

		// Capo 5 forces fallback voicing above fret 5 for chords with lower frets
		const capoVoicing = resolveGuitarVoicing("Cmaj7", GUITAR_TUNINGS.standard, 5, BRAZILIAN_I18N);
		assert.ok(capoVoicing.frets.every((fret) => fret === null || fret >= 5));

		// DADGAD fallback voicing produces valid frets
		const dadgadVoicing = resolveGuitarVoicing("Dm7", GUITAR_TUNINGS.dadgad, 0);
		assert.ok(dadgadVoicing.frets.some((fret) => fret !== null));
	});

	it("syncs cover video callouts and wires ExternalMediaHandler to StemMixer", () => {
		const bar2Callout = getActiveVideoCallout(GUITAR_STAGE_PRESET.callouts, 2);
		assert.ok(bar2Callout !== null);
		assert.equal(bar2Callout.chord, "A7(b13)");

		let played = false;
		let paused = false;

		const fakeVideo: VideoElementLike = {
			currentTime: 0,
			duration: 120,
			playbackRate: 1,
			volume: 1,
			play: () => {
				played = true;
			},
			pause: () => {
				paused = true;
			},
		};

		const mixer = new StemMixer({ durationSec: 120, initialRate: 0.8 });
		mixer.attachExternalMedia(createVideoExternalMediaHandler(fakeVideo));
		assert.equal(fakeVideo.playbackRate, 0.8);

		mixer.seek(14.5);
		assert.equal(fakeVideo.currentTime, 14.5);

		mixer.play();
		assert.equal(played, true);

		mixer.pause();
		assert.equal(paused, true);
	});
});

describe("Piano Stage domain math: MidiWaitController & keyboard layout", () => {
	it("parses MIDI note-on and note-off messages accurately", () => {
		assert.deepEqual(parseMidiMessage(new Uint8Array([0x90, 60, 100])), {
			kind: "note-on",
			note: 60,
			velocity: 100,
			channel: 1,
		});

		assert.deepEqual(parseMidiMessage(new Uint8Array([0x90, 60, 0])), {
			kind: "note-off",
			note: 60,
			velocity: 0,
			channel: 1,
		});

		assert.deepEqual(parseMidiMessage(new Uint8Array([0x82, 64, 40])), {
			kind: "note-off",
			note: 64,
			velocity: 40,
			channel: 3,
		});
	});

	it("enforces LH / RH / Both hand isolation, tracks hit/waiting/wrong states, and advances on completion", () => {
		let pauseCount = 0;
		let advanceCount = 0;

		const controller = new MidiWaitController({
			steps: PIANO_STAGE_PRESET.waitSteps,
			enabled: true,
			handMode: "both",
			onPauseTransport: () => {
				pauseCount += 1;
			},
			onStepAdvance: () => {
				advanceCount += 1;
			},
		});

		// Step 1 requires LH [50] + RH [61, 66, 69]
		let snap = controller.getSnapshot();
		assert.equal(snap.stepIndex, 0);
		assert.deepEqual(snap.waitingNotes, [50, 61, 66, 69]);
		assert.equal(controller.getKeyVisualState(50), "waiting");

		// Wrong key turns red
		controller.noteOn(62, 80);
		assert.equal(controller.getKeyVisualState(62), "wrong");
		controller.noteOff(62);
		assert.equal(controller.getKeyVisualState(62), "idle");

		// Switch to LH-only isolation -> only MIDI 50 required!
		controller.setHandMode("lh");
		snap = controller.getSnapshot();
		assert.deepEqual(snap.targetNotes, [50]);

		// Attach a mock MIDIInput and send Note On 50
		const mockInput: MidiInputLike = { name: "Mock KeyLab", onmidimessage: null };
		controller.attachMidiInput(mockInput);
		assert.equal(controller.getSnapshot().midiInputName, "Mock KeyLab");

		mockInput.onmidimessage?.({ data: new Uint8Array([0x90, 50, 92]) });

		snap = controller.getSnapshot();
		assert.equal(snap.stepIndex, 1, "should advance to step 2 after LH note hit");
		assert.equal(snap.completedSteps, 1);
		assert.equal(advanceCount, 1);

		// Switch to RH-only on Step 2 (requires [61, 64, 67])
		controller.setHandMode("rh");
		controller.noteOn(61, 88);
		assert.equal(controller.getKeyVisualState(61), "hit");
		assert.equal(controller.getKeyVisualState(64), "waiting");

		controller.noteOn(64, 88);
		controller.noteOn(67, 88);
		assert.equal(controller.getSnapshot().stepIndex, 2);

		controller.setEnabled(false);
		controller.setEnabled(true);
		assert.ok(pauseCount >= 1);

		controller.dispose();
	});

	it("builds white and black piano key geometry for SVG rendering", () => {
		const layout = buildPianoKeyboardLayout(45, 71);
		assert.equal(layout.whiteKeys.length, 16);
		assert.equal(layout.blackKeys.length, 11);
		assert.ok(layout.width > 0);
	});
});

describe("Vocal Stage domain math: YIN pitch detection, comfort range & chord transposition", () => {
	it("detects exact Hz, MIDI note, and signed cents on synthetic sine waves", () => {
		const sampleRate = 44100;

		// Exact A4 = 440 Hz -> MIDI 69, 0 cents
		const a4 = detectPitchYin(makeSineWave(440, sampleRate), sampleRate);
		assert.ok(a4.hz !== null && Math.abs(a4.hz - 440) < 0.8);
		assert.equal(a4.nearestMidi, 69);
		assert.equal(a4.noteName, "A4");
		assert.ok(Math.abs(a4.cents) <= 2);
		assert.ok(a4.clarity > 0.9);

		// C4 + 15 cents sharp
		const c4SharpHz = midiToHz(60) * 2 ** (15 / 1200);
		const c4Sharp = detectPitchYin(makeSineWave(c4SharpHz, sampleRate), sampleRate);
		assert.equal(c4Sharp.nearestMidi, 60);
		assert.equal(c4Sharp.noteName, "C4");
		assert.ok(Math.abs(c4Sharp.cents - 15) <= 2, `expected ~+15 cents, got ${String(c4Sharp.cents)}`);

		// Silence returns null pitch
		const silent = detectPitchYin(new Float32Array(2048), sampleRate);
		assert.equal(silent.hz, null);
		assert.equal(silent.noteName, null);
	});

	it("evaluates vocal comfort range warnings and transposes localized chord lines", () => {
		// Original Bb3 (58) – F4 (65), comfort range G2 (43) – E4 (64)
		const comfy = evaluateComfortRange(58, 65, -2, { low: "G2", high: "E4" });
		assert.equal(comfy.status, "comfortable");
		assert.equal(comfy.warning, null);

		const tooHigh = evaluateComfortRange(58, 65, 3, { low: "G2", high: "E4" });
		assert.equal(tooHigh.status, "too-high");
		assert.equal(tooHigh.semitonesAbove, 4);
		assert.ok(tooHigh.warning !== null);

		const tooLow = evaluateComfortRange(45, 55, -5, { low: "G2", high: "E4" });
		assert.equal(tooLow.status, "too-low");
		assert.equal(tooLow.semitonesBelow, 3);

		const transposed = transposeChordLine("Bb/Ab Gm6", -2, BRAZILIAN_I18N);
		assert.match(transposed, /A♭\/G♭/);
		assert.match(transposed, /Fm6/);
	});
});

describe("Chromium browser tests: Artifacts-style Guitar, Piano & Vocal Stages", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-stages-browser-")));
		libraryDir = join(tempRoot, "library");

		// Save a config so tom.app boots directly into Studio Home rather than Onboarding.
		const config = createDefaultTomConfig({ storage: { libraryDir } });
		await saveTomConfig(config);

		process.env["TOM_LIBRARY_DIR"] = libraryDir;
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

		if (tempRoot.length > 0) {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it("opens Practice Stage, loads local Bravura SMuFL font, toggles collapsible chat, and switches light/dark themes", async () => {
		await page.browser.click('[data-tom-nav="stage"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-empty="true"]') !== null`);
		await page.browser.click('[data-tom-stage-open-sandbox="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-shell="true"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-score-svg-host="true"] svg') !== null`);

		// Verify Bravura.woff2 font face loaded cleanly offline
		const bravuraLoaded = await page.browser.evaluate<boolean>(`(async () => {
			await document.fonts.ready;
			const faces = [...document.fonts].filter((f) => f.family.includes("TomBravura"));
			return faces.some((f) => f.status === "loaded");
		})()`);

		assert.equal(bravuraLoaded, true, "expected local Bravura.woff2 @font-face to load offline");

		// Collapsible Tom coaching chat column toggles cleanly
		const chatInitiallyVisible = await page.browser.evaluate<boolean>(
			`document.querySelector('[data-tom-stage-chat="true"]') !== null`,
		);

		assert.equal(chatInitiallyVisible, true);

		await page.browser.click('[data-tom-stage-chat-toggle="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-stage-shell="true"]')?.getAttribute("data-chat-collapsed") === "true"`,
		);

		const chatHidden = await page.browser.evaluate<boolean>(
			`document.querySelector('[data-tom-stage-chat="true"]') === null`,
		);

		assert.equal(chatHidden, true);

		// Re-open chat column
		await page.browser.click('[data-tom-stage-chat-toggle="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-chat="true"]') !== null`);

		// Light -> Dark Bossa Studio theme toggle works on Stage
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);

		// Switch back to Light Papel Pólen
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "light"`);
	});

	it("drives Guitar Stage: video callout sync, ScoreCanvas, tuning switch, capo bar, and chord diagram", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-guitar-stage="true"]') !== null`);

		const initialCallout = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-video-callout="true"]')?.textContent ?? ""`,
		);

		assert.match(initialCallout, /A7\(b13\)/);

		// Increment capo to 2 -> capo bar renders on SVG fretboard
		await page.browser.click('[data-tom-capo-inc="true"]');
		await page.browser.click('[data-tom-capo-inc="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-capo-value="true"]')?.textContent === "2"`);

		const hasCapoBar = await page.browser.evaluate<boolean>(
			`document.querySelector('[data-tom-capo-bar="true"]') !== null`,
		);

		assert.equal(hasCapoBar, true, "expected capo bar rendered on fretboard SVG");

		// Switch tuning to DADGAD
		await page.browser.evaluate(`(() => {
			const sel = document.querySelector('[data-tom-guitar-tuning="true"]');
			if (!sel) { throw new Error("missing tuning select"); }
			sel.value = "dadgad";
			sel.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);

		await page.browser.wait(
			`document.querySelector('[data-tom-guitar-fretboard="true"]')?.getAttribute("data-tom-tuning") === "dadgad"`,
		);

		// Chord diagram card is rendered
		const diagramText = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-chord-diagram="true"]')?.textContent ?? ""`,
		);

		assert.match(diagramText, /Capo 2/);
	});

	it("drives Piano Stage: Grand Staff, LH/RH hand isolation, and Web MIDI Wait Mode via interactive SVG keyboard", async () => {
		await page.browser.click('[data-tom-stage-tab="piano"]');
		await page.browser.wait(`document.querySelector('[data-tom-piano-stage="true"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-piano-keyboard="true"]') !== null`);

		// Switch to LH only so Step 1 requires only D3 (MIDI 50)
		await page.browser.click('[data-tom-hand-mode="lh"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-hand-mode="lh"]')?.getAttribute("aria-pressed") === "true"`,
		);

		const key50Waiting = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-piano-key="50"]')?.getAttribute("data-tom-key-state") ?? ""`,
		);

		assert.equal(key50Waiting, "waiting");

		// Play key D3 (MIDI 50) on the SVG keyboard -> Wait Mode advances to Step 2!
		await page.browser.click('[data-tom-piano-key="50"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-wait-completed="true"]')?.textContent?.includes("Cleared 1")`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-wait-step="true"]')?.textContent?.includes("Bar 2")`);
	});

	it("drives Vocal / Karaoke Stage: stem presets, formant-safe transpose, comfort-range warning, and live pitch contour SVG", async () => {
		await page.browser.click('[data-tom-stage-tab="vocal"]');
		await page.browser.wait(`document.querySelector('[data-tom-vocal-stage="true"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-pitch-contour-svg="true"]') !== null`);

		// Switch vocal stem preset to Guide 25%
		await page.browser.click('[data-tom-vocal-quick-preset="guide-25"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-vocal-quick-preset="guide-25"]')?.getAttribute("aria-pressed") === "true"`,
		);

		// Initially comfortable at -2 st
		const initialComfort = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-comfort-badge="true"]')?.getAttribute("data-tom-comfort-status") ?? ""`,
		);

		assert.equal(initialComfort, "comfortable");

		// Transpose up +4 semitones (from -2 to +2) -> exceeds E4 comfort ceiling and shows warning badge
		for (let i = 0; i < 4; i += 1) {
			await page.browser.click('[data-tom-vocal-transpose-inc="true"]');
		}

		await page.browser.wait(
			`document.querySelector('[data-tom-comfort-badge="true"]')?.getAttribute("data-tom-comfort-status") === "too-high"`,
		);

		// Inject a synthetic test tone -> updates YIN live pitch readout & SVG contour path
		await page.browser.click('[data-tom-pitch-test-tone="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-pitch-readout="true"]')?.textContent?.includes("on target")`,
		);

		const pathD = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-pitch-path="true"]')?.getAttribute("d") ?? ""`,
		);

		assert.ok(pathD.startsWith("M "), "expected rendered pitch contour SVG path");
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

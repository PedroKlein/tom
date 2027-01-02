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
	GUITAR_TUNINGS,
	type GuitarVideoCallout,
	getActiveVideoCallout,
	type MidiInputLike,
	MidiWaitController,
	midiToHz,
	type PianoWaitStep,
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

const CALLOUTS: readonly GuitarVideoCallout[] = [
	{ id: "c1", startBar: 1, endBar: 1, startSec: 0, endSec: 2, chord: "Dm7", title: "Bar 1", detail: "", fingers: [] },
	{
		id: "c2",
		startBar: 2,
		endBar: 2,
		startSec: 2,
		endSec: 4,
		chord: "A7(b13)",
		title: "Bar 2",
		detail: "",
		fingers: [],
	},
];

const WAIT_STEPS: readonly PianoWaitStep[] = [
	{ id: "s1", bar: 1, beat: 1, timeSec: 0, lhNotes: [50], rhNotes: [61, 66, 69] },
	{ id: "s2", bar: 2, beat: 1, timeSec: 2, lhNotes: [46], rhNotes: [61, 64, 67] },
	{ id: "s3", bar: 3, beat: 1, timeSec: 4, lhNotes: [45], rhNotes: [60, 64, 67] },
];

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

	it("reads a song's tuning written as open strings with octaves, highest first as alphaTex writes it", () => {
		assert.equal(parseGuitarTuning("E4 B3 G3 D3 A2 E2").id, "standard");
		assert.equal(parseGuitarTuning("E4 B3 G3 D3 A2 D2").id, "drop-d");

		const raisedB = parseGuitarTuning("E4 C4 G3 D3 A2 E2");

		assert.equal(raisedB.id, "custom");
		assert.deepEqual(raisedB.midiNotes, [40, 45, 50, 55, 60, 64]);
		assert.deepEqual(raisedB.stringLabels, ["E", "A", "D", "G", "C", "e"]);
		assert.deepEqual(parseGuitarTuning("E2 A2 D3 G3 C4 E4").midiNotes, raisedB.midiNotes);
		assert.deepEqual(parseGuitarTuning("Eb4 Bb3 Gb3 Db3 Ab2 Eb2").midiNotes, [39, 44, 49, 54, 58, 63]);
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
		const bar2Callout = getActiveVideoCallout(CALLOUTS, 2);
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
			steps: WAIT_STEPS,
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

describe("Chromium browser test: Stage without a library source", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-stages-browser-")));
		const libraryDir = join(tempRoot, "library");
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir } }));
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

		await rm(tempRoot, { recursive: true, force: true });
	});

	it("shows an explicit unavailable state with no sandbox, demo song, chords, lyrics or chat", async () => {
		await page.browser.click('[data-tom-nav="stage"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-picker-empty="true"]') !== null`);

		const leaked = await page.browser.evaluate<boolean>(`(() => {
			const text = document.body.textContent ?? "";
			return document.querySelector('[data-tom-stage-open-sandbox], [data-tom-stage-shell], [data-tom-stage-chat]') !== null
				|| /Chega de Saudade|Wave|Águas de Março|A7\\(b13\\)/.test(text);
		})()`);

		assert.equal(leaked, false);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

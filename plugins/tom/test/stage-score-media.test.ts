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
import type { ScoreNoteEvents } from "../src/notation/index.ts";
import { createScoreSynthMedia, type ScoreSynthClock } from "../src/stages/index.ts";
import { seedPractice } from "./study-space-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const SCORE: ScoreNoteEvents = {
	tempo: 60,
	beatsPerBar: 4,
	barCount: 1,
	stringCount: 6,
	events: [
		{ timeSec: 0, durationSec: 1, notes: [{ midi: 60 }] },
		{ timeSec: 1, durationSec: 1, notes: [{ midi: 62 }] },
		{ timeSec: 2, durationSec: 1, notes: [{ midi: 64 }, { midi: 67 }] },
	],
};

function fakeClock(): ScoreSynthClock & { advance: (ms: number) => void } {
	let now = 0;
	let timers: { at: number; run: () => void; id: number }[] = [];
	let nextId = 0;

	return {
		nowMs: () => now,
		setTimer: (run, delayMs) => {
			nextId += 1;
			timers.push({ at: now + delayMs, run, id: nextId });

			return nextId;
		},
		clearTimer: (id) => {
			timers = timers.filter((timer) => timer.id !== id);
		},
		advance: (ms) => {
			const until = now + ms;

			for (;;) {
				const due = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];

				if (due === undefined) {
					break;
				}

				timers = timers.filter((timer) => timer !== due);
				now = due.at;
				due.run();
			}

			now = until;
		},
	};
}

describe("Synthesized score media drives the Stage transport", () => {
	it("plays score notes on the mixer clock, follows speed, seek, transpose, loop and pause, and stops at the end", () => {
		const clock = fakeClock();
		const played: { at: number; midi: readonly number[]; durationSec: number }[] = [];
		let semitones = 0;
		let ended = 0;

		const media = createScoreSynthMedia(
			SCORE,
			{
				playChord: (midi, durationSec) => {
					played.push({ at: clock.nowMs(), midi, durationSec });
				},
				stopAll: () => undefined,
			},
			{
				clock,
				transpose: () => semitones,
				onEnd: () => {
					ended += 1;
				},
			},
		);

		const mixer = new StemMixer({ durationSec: 3 });
		mixer.attachExternalMedia(media);
		mixer.setPlaybackRate(0.5);
		mixer.play();
		clock.advance(2100);

		assert.deepEqual(
			played.map((note) => [note.at, note.midi]),
			[
				[0, [60]],
				[2000, [62]],
			],
		);

		assert.equal(played[0]?.durationSec, 2);
		assert.ok(Math.abs(mixer.getCurrentTime() - 1.05) < 1e-9);

		mixer.pause();
		clock.advance(5000);
		assert.equal(played.length, 2);
		assert.ok(Math.abs(mixer.getCurrentTime() - 1.05) < 1e-9);

		semitones = -2;
		mixer.setPlaybackRate(1);
		mixer.seek(2);
		mixer.play();
		clock.advance(10);
		assert.deepEqual(played[2]?.midi, [62, 65]);

		clock.advance(2000);
		assert.equal(ended, 1);
		assert.equal(mixer.getCurrentTime(), 3);

		played.length = 0;
		semitones = 0;
		media.setLoop({ startSec: 0, endSec: 2 });
		media.seekTo(0);
		media.play();
		clock.advance(4500);

		assert.deepEqual(
			played.map((note) => note.midi[0]),
			[60, 62, 60, 62, 60],
		);

		media.dispose();
		clock.advance(5000);
		assert.equal(played.length, 5);
	});
});

describe(
	"Chromium: a score-only study plays as a synthesized score on the Guitar Stage",
	{ skip: BROWSER_SKIP },
	() => {
		let tempRoot = "";
		let page: OpenedPage;

		before(async () => {
			tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-stage-synth-")));
			const libraryDir = join(tempRoot, "library");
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

		it("shows a compact synthesized-score card, no video frame or stems, and Play advances the transport", async () => {
			await page.browser.click('[data-tom-nav-topic="partido-alto"]');
			await page.browser.wait(`document.querySelector('[data-tom-study-practise="study-technique"]') !== null`);
			await page.browser.click('[data-tom-study-practise="study-technique"]');
			await page.browser.wait(`document.querySelector('[data-tom-media-card="synth"]') !== null`);

			const layout = await page.browser.evaluate<{
				video: boolean;
				cardHeight: number;
				stemsDisabled: boolean;
				playDisabled: boolean;
				kind: string;
			}>(`(() => {
			const card = document.querySelector('[data-tom-media-card="synth"]');
			const fieldset = document.querySelector('[data-tom-stem-mixer] fieldset');
			return {
				video: document.querySelector('[data-tom-guitar-video], video') !== null,
				cardHeight: card.getBoundingClientRect().height,
				stemsDisabled: fieldset !== null && fieldset.disabled,
				playDisabled: document.querySelector('[data-tom-transport-play]').disabled,
				kind: document.querySelector('[data-tom-media-kind]').getAttribute('data-tom-media-kind'),
			};
		})()`);

			assert.equal(layout.video, false);
			assert.ok(layout.cardHeight < 140, `media card should be compact, got ${String(layout.cardHeight)}px`);
			assert.equal(layout.stemsDisabled, true);
			assert.equal(layout.playDisabled, false);
			assert.equal(layout.kind, "synth");

			await page.browser.click("[data-tom-transport-play]");
			await page.browser.wait(`document.querySelector('[data-tom-transport-play]').textContent === "Pause"`);

			await page.browser.wait(`!document.querySelector('[data-tom-stage-time]').textContent.startsWith("0:00")`);

			await page.browser.click("[data-tom-transport-play]");
			await page.browser.wait(`document.querySelector('[data-tom-transport-play]').textContent === "Play"`);
			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});
	},
);

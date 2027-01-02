import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";
import { fingerPassage } from "../src/notation/fingering.ts";
import { renderScoreSvg, scoreNoteEvents, soundingAt } from "../src/notation/index.ts";
import { seedLearnedSong } from "./song-media-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const STANDARD = [40, 45, 50, 55, 59, 64];

function tab(onsets: readonly (readonly number[])[], tuning = STANDARD): string[] {
	return fingerPassage(onsets, tuning).map((chord) =>
		chord.map((pos) => (pos === null ? "x" : `${String(pos.string)}.${String(pos.fret)}`)).join(" "),
	);
}

describe("guitar fingering", () => {
	it("plays a C major scale in open position", () => {
		assert.deepEqual(tab([[48], [50], [52], [53], [55], [57], [59], [60]]), [
			"5.3",
			"4.0",
			"4.2",
			"4.3",
			"3.0",
			"3.2",
			"2.0",
			"2.1",
		]);
	});

	it("finds the open chord shapes", () => {
		assert.deepEqual(
			tab([
				[48, 52, 55, 60, 64],
				[43, 47, 50, 55, 59, 67],
				[45, 52, 57, 60, 64],
				[41, 48, 53, 57, 60, 65],
			]),
			["5.3 4.2 3.0 2.1 1.0", "6.3 5.2 4.0 3.0 2.0 1.3", "5.0 4.2 3.2 2.1 1.0", "6.1 5.3 4.3 3.2 2.1 1.1"],
		);
	});

	it("plays a high line up the neck instead of jumping strings", () => {
		assert.deepEqual(tab([[76], [77], [79], [81], [79], [77]]), ["1.12", "1.13", "1.15", "1.17", "1.15", "1.13"]);
	});

	it("keeps a line over an open bass in one position", () => {
		assert.deepEqual(tab([[45, 69], [72], [74], [76], [74], [72]]), [
			"5.0 2.10",
			"1.8",
			"1.10",
			"1.12",
			"1.10",
			"1.8",
		]);
	});

	it("uses the instrument's tuning", () => {
		const dropD = [38, 45, 50, 55, 59, 64];

		assert.deepEqual(tab([[38], [40], [43]], dropD), ["6.0", "6.2", "6.5"]);
	});

	it("moves notes out of range by octaves and drops what no string is left for", () => {
		assert.deepEqual(tab([[28], [100]]), ["6.0", "1.12"]);
		assert.deepEqual(tab([[40, 45, 50, 55, 59, 64, 69]]), ["6.0 5.0 4.0 3.0 2.0 x 1.5"]);
	});
});

const PITCHED = "\\tempo 60 \\ts 4 4 \\staff {score} . C3.4 (C3 E3 G3 C4).4 G3.4 E4.4 | A4.2 D3.2 |";

function fretsIn(svg: string): string[] {
	return [...svg.matchAll(/>(\d+)<\/text>/gu)].map((match) => match[1] ?? "");
}

describe("tab for pitch-only scores", () => {
	it("renders a tab staff for the tuning and switches between staff, tab and both", () => {
		const staffOnly = renderScoreSvg(PITCHED, "alphatex", { mode: "classical-guitar" });
		assert.equal(staffOnly.tabAvailable, false);

		const views = (["staff", "tab", "both"] as const).map((view) =>
			renderScoreSvg(PITCHED, "alphatex", {
				mode: "classical-guitar",
				tuning: STANDARD,
				layers: { standardStaff: view !== "tab", tab: view !== "staff" },
			}),
		);

		const [staff, tabs, both] = views;
		assert.ok(staff !== undefined && tabs !== undefined && both !== undefined);
		assert.ok(views.every((view) => view.tabAvailable));
		assert.ok(both.totalHeight > staff.totalHeight && both.totalHeight > tabs.totalHeight);

		assert.deepEqual(
			fretsIn(staff.chunks.map((chunk) => chunk.svg).join("")).filter((text) => text === "3"),
			[],
		);

		const tabFrets = fretsIn(tabs.chunks.map((chunk) => chunk.svg).join(""));
		for (const fret of ["3", "2", "0", "1", "5"]) {
			assert.ok(tabFrets.includes(fret), `tab shows fret ${fret}: ${tabFrets.join(" ")}`);
		}
	});

	it("keeps the frets a score already has for its tuning", () => {
		const fretted = "\\tempo 60 \\ts 4 4 . 5.5.4 7.4.4 5.1.2 |";
		const events = scoreNoteEvents(fretted, "alphatex", STANDARD);

		assert.deepEqual(
			events.events.map((event) => event.notes.map((note) => `${String(note.string)}.${String(note.fret)}`)),
			[["5.5"], ["4.7"], ["1.5"]],
		);
	});

	it("finds the string and fret sounding at a playback time through the sync points", () => {
		const events = scoreNoteEvents(PITCHED, "alphatex", STANDARD);

		const syncPoints = [
			{ bar: 1, timeSec: 10 },
			{ bar: 2, timeSec: 18 },
		];

		const at = (timeSec: number): readonly string[][] => {
			const sounding = soundingAt(events, timeSec, syncPoints);

			return [sounding.now, sounding.next].map((notes) =>
				notes.map((note) => `${String(note.string)}.${String(note.fret)}`).sort(),
			);
		};

		assert.deepEqual(at(10.5), [["5.3"], ["2.1", "3.0", "4.2", "5.3"]]);
		assert.deepEqual(at(12.1), [["2.1", "3.0", "4.2", "5.3"], ["3.0"]]);
		assert.deepEqual(at(17), [["1.0"], ["1.5"]]);
		assert.deepEqual(at(21), [["4.0"], []]);
	});
});

describe(
	"Chromium: the Guitar Stage shows a learned song as tab and on a live fretboard",
	{ skip: BROWSER_SKIP },
	() => {
		let tempRoot = "";
		let page: OpenedPage;

		before(async () => {
			tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-guitar-tab-")));
			process.env["TOM_LIBRARY_DIR"] = (await seedLearnedSong(tempRoot, { score: true })).libraryDir;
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

		it("switches the score between staff, tab and both, and lights the notes at the playhead on the fretboard and keyboard", async () => {
			await page.browser.click('[data-tom-nav="stage"]');
			await page.browser.wait(`document.querySelector('[data-tom-stage-pick-song="learned"]') !== null`);
			await page.browser.click('[data-tom-stage-pick-song="learned"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-score-shows="both"] [data-tom-score-svg-host] svg') !== null`,
			);

			assert.deepEqual(
				await page.browser.evaluate<string[]>(
					`[...document.querySelectorAll('[data-tom-layer-toolbar] button')].map((button) => button.textContent)`,
				),
				["Staff", "Tab", "Both"],
			);

			const height = `document.querySelector('[data-tom-score-svg-host]').getBoundingClientRect().height`;
			const heights: Record<string, number> = {};

			for (const view of ["tab", "staff", "both"]) {
				await page.browser.click(`[data-tom-score-view="${view}"]`);
				await page.browser.wait(`document.querySelector('[data-tom-score-shows="${view}"]') !== null`);

				assert.equal(
					await page.browser.evaluate<string | null>(
						`document.querySelector('[data-tom-score-view="${view}"]').getAttribute("aria-pressed")`,
					),
					"true",
				);

				heights[view] = await page.browser.evaluate<number>(height);
			}

			assert.ok((heights["both"] ?? 0) > (heights["tab"] ?? 0) && (heights["both"] ?? 0) > (heights["staff"] ?? 0));

			const dots = `[...document.querySelectorAll('[data-tom-live-fretboard] [data-tom-fret-dot]')].map((dot) => dot.dataset.tomFretTone + ":" + dot.dataset.tomFretDot).sort().join(" ")`;

			await page.browser.wait(`document.querySelector('[data-tom-live-fretboard]') !== null`);
			assert.equal(await page.browser.evaluate<string>(dots), "next:2-3 now:2-1");

			await page.browser.click('[data-tom-transport-section="verse"]');
			await page.browser.wait(`${dots} === "next:1-0 now:2-3"`);

			await page.browser.click('[data-tom-bar="4"]');
			await page.browser.wait(`${dots} === "now:1-1"`);

			assert.match(
				await page.browser.evaluate<string>(
					`document.querySelector('[data-tom-guitar-fretboard]').getAttribute("aria-label")`,
				),
				/Now: string 1 fret 1/u,
			);

			const keys = `[...document.querySelectorAll('[data-tom-key-sounding]')].map((key) => key.dataset.tomKeySounding + ":" + key.querySelector("text")?.textContent).sort().join(" ")`;

			await page.browser.click('[data-tom-stage-tab="piano"]');
			await page.browser.wait(`document.querySelector('[data-tom-piano-keyboard]') !== null`);
			await page.browser.click('[data-tom-bar="2"]');
			await page.browser.wait(`${keys} === "next:E4 now:D4"`);

			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});
	},
);

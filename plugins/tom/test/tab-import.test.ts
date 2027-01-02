// Importing a person's tab: alphaTex, MusicXML and Guitar Pro become one track of alphaTex with the notes, bars, tuning
// and chords an alignment to the recording needs, and an alignment's quarter times become the score's sync points.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderScoreSvg, scoreNoteEvents } from "../src/notation/index.ts";
import alphaTab from "../src/notation/vendor/alphatab.cjs";
import { importTab, TabImportFailed, tabSyncPoints } from "../src/server/tab-import.ts";

const TAB = String.raw`\title "Drill" \tempo 90
\track "Guitar"
\tuning E4 C4 G3 D3 A2 E2
. 0.6.4 {ch "Em"} 2.5.4 (0.1 0.6).4 r.4 | 3.3.2 {ch "G"} 3.3{t}.2 |`;

const MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>Scale</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
    </measure>
    <measure number="2">
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>2</duration><type>half</type></note>
    </measure>
  </part>
</score-partwise>`;

describe("tab import", () => {
	it("reads typed alphaTex into notes, bars, tuning and chords, leaving out tied continuations", () => {
		const tab = importTab({ data: TAB, format: "alphatex" });

		assert.equal(tab.title, "Drill");
		assert.equal(tab.bpm, 90);
		assert.deepEqual(tab.tuning, [64, 60, 55, 50, 45, 40]);

		assert.deepEqual(tab.notes, [
			{ q: 0, pitch: 40 },
			{ q: 1, pitch: 47 },
			{ q: 2, pitch: 40 },
			{ q: 2, pitch: 64 },
			{ q: 4, pitch: 58 },
		]);

		assert.deepEqual(tab.chords, [
			{ bar: 1, beat: 1, name: "Em" },
			{ bar: 2, beat: 1, name: "G" },
		]);

		assert.deepEqual(tab.barStarts, [
			{ bar: 1, quarter: 0 },
			{ bar: 2, quarter: 4 },
		]);

		assert.equal(tab.endQuarter, 8);
		assert.match(tab.alphaTex, /\\tuning \(E4 C4 G3 D3 A2 E2\)/u);
		assert.deepEqual(importTab({ data: tab.alphaTex, format: "alphatex" }).notes, tab.notes);
	});

	it("shows the tab's chord names above the staff and keeps its strings and frets in the song's tuning", () => {
		const tab = importTab({ data: TAB, format: "alphatex" });
		const tuning = [40, 45, 50, 55, 60, 64];
		const rendered = renderScoreSvg(tab.alphaTex, "alphatex", { mode: "classical-guitar", tuning });

		assert.deepEqual(
			rendered.summary.bars.map((bar) => bar.chords),
			[["Em"], ["G"]],
		);

		assert.ok(rendered.chunks.some((chunk) => chunk.svg.includes(">Em<")));

		assert.deepEqual(
			scoreNoteEvents(tab.alphaTex, "alphatex", tuning).events[2]?.notes.map(({ string, fret }) => [string, fret]),
			[
				[1, 0],
				[6, 0],
			],
		);
	});

	it("reads MusicXML text and a Guitar Pro file, keeping only the chosen track", () => {
		const xml = importTab({ data: MUSICXML, format: "musicxml" });

		assert.equal(xml.title, "Scale");

		assert.deepEqual(xml.notes, [
			{ q: 0, pitch: 60 },
			{ q: 1, pitch: 64 },
			{ q: 2, pitch: 67 },
		]);

		assert.deepEqual(xml.barStarts, [
			{ bar: 1, quarter: 0 },
			{ bar: 2, quarter: 2 },
		]);

		const twoTracks = alphaTab.importer.ScoreLoader.loadAlphaTex(
			String.raw`\track "Piano" \instrument piano C4.4 D4.4 E4.4 F4.4 | \track "Guitar" \tuning E4 B3 G3 D3 A2 E2 5.1.2 7.1.2 |`,
			new alphaTab.Settings(),
		);

		const gp = new alphaTab.exporter.Gp7Exporter().export(twoTracks, new alphaTab.Settings());
		const guitar = importTab({ data: gp, format: "guitarpro" });

		assert.equal(guitar.trackName, "Guitar");

		assert.deepEqual(guitar.notes, [
			{ q: 0, pitch: 69 },
			{ q: 2, pitch: 71 },
		]);

		assert.doesNotMatch(guitar.alphaTex, /Piano/u);
		assert.equal(importTab({ data: gp, format: "guitarpro", track: 0 }).trackName, "Piano");
		assert.throws(() => importTab({ data: gp, format: "guitarpro", track: 2 }), /has 2 tracks/u);
	});

	it("explains a tab it can't read", () => {
		assert.throws(() => importTab({ data: '\\track "G" 0.6.4 (((', format: "alphatex" }), {
			name: "Error",
			message: /^The alphatex tab could not be read: line 1:19 Unexpected 'LParen' token/u,
		});

		assert.throws(() => importTab({ data: new Uint8Array([1, 2, 3]), format: "guitarpro" }), TabImportFailed);
		assert.throws(() => importTab({ data: '\\track "G" r.1 |', format: "alphatex" }), /no notes/u);
	});

	it("places a sync point at each aligned bar start, between the aligned quarters", () => {
		const tab = { barStarts: [0, 4, 8, 12].map((quarter, index) => ({ bar: index + 1, quarter })) };

		assert.deepEqual(
			tabSyncPoints(tab, [
				{ quarter: 0, timeSec: 6.5 },
				{ quarter: 3, timeSec: 7.7 },
				{ quarter: 5, timeSec: 8.7 },
				{ quarter: 8, timeSec: 10.1 },
			]),
			[
				{ bar: 1, beat: 1, timeSec: 6.5 },
				{ bar: 2, beat: 1, timeSec: 8.2 },
				{ bar: 3, beat: 1, timeSec: 10.1 },
			],
		);

		assert.deepEqual(tabSyncPoints(tab, []), []);
	});
});

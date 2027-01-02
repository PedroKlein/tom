// Reads an alphaTex tab into reference notes (q in quarters, string, fret, pitch). usage: node alphatex_notes.mjs tab.alphatex out.json
import { readFileSync, writeFileSync } from "node:fs";
import * as alphaTab from "/Users/i572543/Dev/github.com/PedroKlein/tom/main/plugins/tom/node_modules/@coderline/alphatab/dist/alphaTab.core.mjs";
const imp = new alphaTab.importer.AlphaTexImporter();
imp.initFromString(readFileSync(process.argv[2], "utf8"), new alphaTab.Settings());
let score;
try { score = imp.readScore(); } catch (e) {
	const d = [...(imp.parserDiagnostics?.items ?? []), ...(imp.semanticDiagnostics?.items ?? []), ...(imp.lexerDiagnostics?.items ?? [])].filter((x) => x.severity >= 2 || /rror/.test(String(x.severity)));
	for (const x of d.slice(0, 30)) console.error(`line ${x.start?.line}:${x.start?.col} ${x.message}`);
	process.exit(1);
}
const staff = score.tracks[0].staves[0];
const notes = [];
staff.bars.forEach((bar, i) => bar.voices.forEach((voice) => voice.beats.forEach((beat) => beat.notes.forEach((n) => {
	if (n.isTieDestination || n.isDead) return;
	const q = (bar.masterBar.start + beat.playbackStart) / 960;
	const harmonic = Boolean(n.harmonicType);
	const open = staff.stringTuning.tunings[n.string - 1 < 0 ? 0 : staff.stringTuning.tunings.length - n.string];
	notes.push({ bar: i + 1, q, string: staff.stringTuning.tunings.length - n.string + 1, fret: n.fret, harmonic, pitch: harmonic ? n.realValue : n.realValue, chord: beat.chord?.name ?? null });
}))));
writeFileSync(process.argv[3], JSON.stringify(notes));
console.log(notes.length, "notes", new Set(notes.map((n) => n.q)).size, "onsets");

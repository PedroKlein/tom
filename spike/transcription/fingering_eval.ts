// Scores Tom's fingering against the reference's strings and frets. usage: node fingering_eval.ts ref_notes.json
import { readFileSync } from "node:fs";
import { fingerPassage } from "../../plugins/tom/src/notation/fingering.ts";

type Note = { q: number; string: number; fret: number; pitch: number; harmonic: boolean };
const notes = (JSON.parse(readFileSync(process.argv[2], "utf8")) as Note[]).filter((n) => !n.harmonic);
const byQ = new Map<number, Note[]>();
for (const n of notes) byQ.set(n.q, [...(byQ.get(n.q) ?? []), n]);
const groups = [...byQ.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g);

for (const [name, tuning] of [["standard E A D G B E", [40, 45, 50, 55, 59, 64]], ["actual E A D G C E", [40, 45, 50, 55, 60, 64]]] as const) {
	const out = fingerPassage(groups.map((g) => g.map((n) => n.pitch)), tuning);
	let exact = 0, string = 0, total = 0, shapes = 0;
	groups.forEach((g, i) => {
		let all = true;
		g.forEach((n, j) => {
			const p = out[i]?.[j];
			total++;
			if (p && p.string === n.string) string++;
			if (p && p.string === n.string && p.fret === n.fret) exact++; else all = false;
		});
		if (all) shapes++;
	});
	console.log(`${name}: notes ${total}, string+fret ${(exact / total).toFixed(3)}, string ${(string / total).toFixed(3)}, whole onsets ${(shapes / groups.length).toFixed(3)}`);
}

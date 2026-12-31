import type { FormatExample } from "./index.ts";
import { EXAMPLE_TIMESTAMP, jsonFile } from "./json.ts";

export const vocabularyExamples: readonly FormatExample[] = [
	{
		kind: "vocabulary",
		title: "ii–V guide-tone line in C",
		note: "Tailored to a fictional pianist learning to comp on a MIDI keyboard: a four-note guide-tone line over Dm7–G7–Cmaj7, written as a study exercise, with practiced keys left empty for the key cycle to fill.",
		files: [
			{
				name: "motif.json",
				content: jsonFile({
					id: "ii-v-guide-tones-c",
					title: "ii–V–I guide tones",
					instrumentIds: ["piano"],
					genreIds: ["jazz"],
					originalKey: "C",
					harmonicContext: "Dm7 | G7 | Cmaj7",
					practicedKeys: [],
					notes: "Sevenths resolve down a step to thirds; keep the line in one hand.",
					createdAt: EXAMPLE_TIMESTAMP,
					updatedAt: EXAMPLE_TIMESTAMP,
				}),
			},
			{
				name: "score.alphatex",
				content: '\\tempo 80 . :2 F4 { ch "Dm7" } C5 | :2 F4 { ch "G7" } B4 | :1 E4 { ch "Cmaj7" } |\n',
			},
		],
		blocks: [
			{ type: "score", title: "Line in C", file: "score.alphatex" },
			{ type: "instrument", title: "Keyboard", view: "keyboard", file: "score.alphatex" },
			{ type: "audio", title: "Loop", file: "score.alphatex" },
			{ type: "practice-controls", title: "Take it around the keys", file: "motif.json", controls: ["key-cycle"] },
		],
		uncertainty: "No source cited: guide-tone lines are a general teaching device, not a quotation of any recording.",
	},
];

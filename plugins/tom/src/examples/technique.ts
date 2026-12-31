import type { FormatExample } from "./index.ts";
import { EXAMPLE_TIMESTAMP, jsonFile } from "./json.ts";

export const techniqueExamples: readonly FormatExample[] = [
	{
		kind: "technique",
		title: "Giuliani Op. 1 right-hand arpeggio (p-i-m-a)",
		note: "Tailored to a fictional classical guitarist whose i-m-a fingers collapse above 90 BPM: a tempo ladder from 76 to 108 in 8 BPM steps and a 12-key cycle keep the pattern slow and portable. The rep history starts empty because only logged practice may fill it.",
		files: [
			{
				name: "drill.json",
				content: jsonFile({
					id: "giuliani-op1-pima",
					title: "Giuliani Op. 1 (p-i-m-a)",
					category: "etude",
					instrumentIds: ["nylon-guitar"],
					cycle12Keys: true,
					completedKeys: [],
					tempoLadder: { startBpm: 76, targetBpm: 108, stepBpm: 8, repsPerStep: 5 },
					repHistory: [],
					notes: "Keep right-hand thumb relaxed and plant i-m-a cleanly between arpeggio shifts.",
					createdAt: EXAMPLE_TIMESTAMP,
					updatedAt: EXAMPLE_TIMESTAMP,
				}),
			},
			{
				name: "arpeggio.alphatex",
				content: "\\tempo 76 . :8 3.5 3.3 0.2 0.1 3.5 3.3 0.2 0.1 |\n",
			},
		],
		blocks: [
			{ type: "score", title: "Pattern in C", file: "arpeggio.alphatex" },
			{ type: "instrument", title: "Right-hand map", view: "fretboard", file: "arpeggio.alphatex" },
			{
				type: "practice-controls",
				title: "Ladder and keys",
				file: "drill.json",
				controls: ["tempo-ladder", "key-cycle"],
			},
			{ type: "audio", title: "Play at the current rung", file: "arpeggio.alphatex" },
		],
	},
];

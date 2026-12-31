import type { FormatExample } from "./index.ts";
import { EXAMPLE_TIMESTAMP, jsonFile } from "./json.ts";

export const rhythmExamples: readonly FormatExample[] = [
	{
		kind: "rhythm",
		title: "Partido alto on a three-lane grid",
		note: "Tailored to a fictional learner who plays samba on nylon guitar but rushes the off-beats: a slow 82 BPM floor and a constant shaker lane give a steady 16th reference under the accents.",
		files: [
			{
				name: "rhythm-pattern.json",
				content: jsonFile({
					id: "partido-alto",
					name: "Partido Alto",
					meter: "2/4",
					subdivision: "sixteenth",
					bars: 2,
					bpmRange: { min: 82, max: 124 },
					lanes: [
						{
							id: "surdo",
							label: "Surdo",
							role: "bass",
							steps: [1, 0, 0, 1, 2, 0, 0, 0, 1, 0, 0, 1, 2, 0, 0, 0],
						},
						{
							id: "tamborim",
							label: "Tamborim",
							role: "lead",
							steps: [0, 0, 2, 0, 0, 1, 0, 2, 0, 1, 0, 0, 2, 0, 0, 1],
						},
						{
							id: "shaker",
							label: "Shaker",
							role: "shaker",
							steps: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
						},
					],
					genreIds: ["samba", "partido-alto"],
					notes: "Emphasizes the anticipated off-beat accents across the barline.",
					createdAt: EXAMPLE_TIMESTAMP,
					updatedAt: EXAMPLE_TIMESTAMP,
				}),
			},
			{
				name: "practice-notes.md",
				content:
					"# How to practice\n\nClap the tamborim lane alone at 82 BPM while the shaker plays. Add the surdo only when four repeats in a row land on the grid.\n",
			},
		],
		blocks: [
			{ type: "text", title: "How to practice", file: "practice-notes.md" },
			{ type: "rhythm-grid", title: "Partido alto, 2 bars", file: "rhythm-pattern.json" },
			{ type: "audio", title: "Loop", file: "rhythm-pattern.json" },
		],
		uncertainty:
			"No source cited: the accent placement is one common reading of partido alto, and regional players vary it.",
	},
];

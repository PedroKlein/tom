import type { FormatExample } from "./index.ts";
import { EXAMPLE_TIMESTAMP, jsonFile } from "./json.ts";

export const earExamples: readonly FormatExample[] = [
	{
		kind: "ear",
		title: "Major vs. minor sevenths in D",
		note: "Tailored to a fictional learner whose probe mixed up maj7 and m7 chords: one key, two qualities, and an empty history so the first logged attempt sets the baseline.",
		files: [
			{
				name: "ear-drill.json",
				content: jsonFile({
					id: "d-seventh-qualities",
					title: "Hear maj7 against m7 in D",
					kind: "chord-qualities",
					key: "D",
					history: [],
					notes: "Play each chord once, block voiced; answer before replaying.",
					createdAt: EXAMPLE_TIMESTAMP,
					updatedAt: EXAMPLE_TIMESTAMP,
				}),
			},
		],
		blocks: [
			{ type: "audio", title: "Stimulus", file: "ear-drill.json" },
			{ type: "check", title: "Which quality?", file: "ear-drill.json" },
		],
	},
];

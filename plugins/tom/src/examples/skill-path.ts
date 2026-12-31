import type { FormatExample } from "./index.ts";
import { EXAMPLE_TIMESTAMP, jsonFile } from "./json.ts";

export const skillPathExamples: readonly FormatExample[] = [
	{
		kind: "skill-path",
		title: "From triads to the bossa thumb",
		note: "Tailored to a fictional guitarist who can strum open chords but not keep a thumb bass: three ordered steps, the first ready and the rest locked behind it, with no evidence because mastery lives in the learner's own skills file.",
		files: [
			{
				name: "skill-path.json",
				content: jsonFile({
					skills: [
						{
							id: "closed-seventh-shapes",
							title: "Closed 7th-chord shapes on strings 2–5",
							domain: "guitar",
							status: "ready",
							prerequisites: [],
							evidence: [],
							terms: { "pt-BR": "Acordes de sétima fechados" },
							createdAt: EXAMPLE_TIMESTAMP,
							updatedAt: EXAMPLE_TIMESTAMP,
						},
						{
							id: "thumb-bass-independence",
							title: "Thumb bass independent of the fingers",
							domain: "guitar",
							status: "locked",
							prerequisites: ["closed-seventh-shapes"],
							evidence: [],
							terms: { "pt-BR": "Independência do polegar" },
							createdAt: EXAMPLE_TIMESTAMP,
							updatedAt: EXAMPLE_TIMESTAMP,
						},
						{
							id: "syncopated-finger-pluck",
							title: "Syncopated finger pluck at 90 BPM",
							domain: "rhythm",
							status: "locked",
							prerequisites: ["thumb-bass-independence"],
							evidence: [],
							terms: { "pt-BR": "Pinçada sincopada" },
							createdAt: EXAMPLE_TIMESTAMP,
							updatedAt: EXAMPLE_TIMESTAMP,
						},
					],
				}),
			},
			{
				name: "path.md",
				content:
					"# Why this order\n\nShapes first, so the left hand stops needing attention. Then the thumb alone, then the fingers against it.\n",
			},
		],
		blocks: [{ type: "text", title: "Why this order", file: "path.md" }],
	},
];

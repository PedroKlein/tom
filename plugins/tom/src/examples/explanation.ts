import type { FormatExample } from "./index.ts";

export const explanationExamples: readonly FormatExample[] = [
	{
		kind: "explanation",
		title: "What a tritone substitution does",
		note: "Tailored to a fictional learner who asked why ii–♭II7–I sounds smooth: a short explanation tied to one score example they can hear, instead of a theory chapter.",
		files: [
			{
				name: "explanation.md",
				content:
					"# Tritone substitution\n\nG7 and D♭7 share the same tritone (B and F, spelled C♭ and F in D♭7). Swapping one for the other keeps the tension that wants to resolve and turns the bass motion into a half step: D → D♭ → C.\n\nListen for the bass sliding down while the two upper voices stay put.\n",
			},
			{
				name: "example.alphatex",
				content:
					'\\tempo 72 . :2 (D3 F4 C5) { ch "Dm7" } (Db3 F4 Cb5) { ch "Db7" } | :1 (C3 E4 B4) { ch "Cmaj7" } |\n',
			},
		],
		blocks: [
			{ type: "text", file: "explanation.md" },
			{ type: "score", title: "Hear it", file: "example.alphatex" },
			{ type: "audio", file: "example.alphatex" },
		],
	},
];

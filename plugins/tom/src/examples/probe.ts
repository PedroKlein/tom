import type { FormatExample } from "./index.ts";
import { jsonFile } from "./json.ts";

export const probeExamples: readonly FormatExample[] = [
	{
		kind: "probe",
		title: "Name the chord quality",
		note: "Tailored to a fictional learner who said they read chord symbols but never checked it: one objective multiple-choice question the app grades on its own.",
		files: [
			{
				name: "probe.json",
				content: jsonFile({
					task: "Which chord is written in the score?",
					responseKind: "multiple-choice",
					choices: ["Dm7", "Dmaj7", "D7", "Dm6"],
					answerIndex: 1,
				}),
			},
			{ name: "chord.alphatex", content: "\\tempo 80 . :1 (D4 F#4 A4 C#5) |\n" },
		],
		blocks: [
			{ type: "score", title: "Chord", file: "chord.alphatex" },
			{ type: "check", title: "Your answer", file: "probe.json" },
		],
	},
	{
		kind: "probe",
		title: "Describe your right-hand setup",
		note: "Tailored to a fictional fingerstyle guitarist before a technique plan: an open question the agent grades against a rubric, so the next proposal starts from what they actually do.",
		files: [
			{
				name: "probe.json",
				content: jsonFile({
					task: "Play a slow p-i-m-a arpeggio on an open chord, then describe which fingers rest on strings and where tension appears.",
					responseKind: "open",
					rubric:
						"Passes if the answer names each finger's string, says whether the thumb rests or follows through, and locates any tension. Do not grade tone quality from text.",
					instrumentId: "nylon-guitar",
				}),
			},
		],
		blocks: [{ type: "check", title: "Describe it", file: "probe.json" }],
	},
];

import type { FormatExample } from "./index.ts";
import { jsonFile } from "./json.ts";

export const planExamples: readonly FormatExample[] = [
	{
		kind: "plan",
		title: "A 20-minute week for partido alto",
		note: "Tailored to a fictional learner with 20 minutes a day: three accepted study items in order, each with one line on why it comes there, so the plan only links material and adds no new content.",
		files: [
			{
				name: "plan.json",
				content: jsonFile({
					steps: [
						{ studyId: "study-partido-alto", note: "Five minutes of the clapped tamborim lane to warm up time." },
						{ studyId: "study-closed-sevenths", note: "Ten minutes of shapes so the left hand is free." },
						{ studyId: "study-samba-lens", note: "Five minutes listening for beat 2 before playing along." },
					],
				}),
			},
		],
		blocks: [
			{ type: "link", title: "Warm-up", entity: { collection: "studies", id: "study-partido-alto" } },
			{ type: "link", title: "Shapes", entity: { collection: "studies", id: "study-closed-sevenths" } },
			{ type: "link", title: "Listening", entity: { collection: "studies", id: "study-samba-lens" } },
		],
	},
];

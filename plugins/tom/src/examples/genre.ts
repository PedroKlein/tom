import type { FormatExample } from "./index.ts";
import { EXAMPLE_TIMESTAMP, jsonFile } from "./json.ts";

export const genreExamples: readonly FormatExample[] = [
	{
		kind: "genre",
		title: "Samba / partido alto lens",
		note: "Tailored to a fictional nylon-guitar learner who asked what makes samba feel like samba: the lens links the partido alto groove study and keeps one minor cadence as a study-only harmony example, with interpretation and mix traits as short checkable statements.",
		files: [
			{
				name: "genre.json",
				content: jsonFile({
					id: "samba",
					name: "Samba / Partido Alto",
					rhythmPatternIds: ["partido-alto"],
					harmonyTemplates: [
						{
							id: "samba-minor-cadence",
							name: "Samba de Raiz Minor Cadence",
							romanNumerals: ["i6", "V7/iv", "iv7", "V7(♭9)"],
							notes: "Strong bass pickup into beat 2; secondary dominants prepare iv and V with crisp rhythmic stabs.",
						},
					],
					songIds: [],
					referenceIds: [],
					interpretationTraits: [
						"Pulse: Feel the open surdo weight on beat 2; keep 16th-note swing subtle and buoyant, never rigid.",
						"Bass movement: Walk chord tones on the thumb to connect harmonic changes into the downbeat.",
					],
					productionTraits: [
						"Low end: High-pass acoustic guitar gently around 90 Hz so surdo and 7-string baixaria stay defined.",
						"Percussion: Preserve transient snap on tamborim and pandeiro; avoid over-limiting.",
					],
					notes: "Rooted in Rio rodas de samba with conversational call-and-response and strong beat-2 bounce.",
					createdAt: EXAMPLE_TIMESTAMP,
					updatedAt: EXAMPLE_TIMESTAMP,
				}),
			},
			{
				name: "overview.md",
				content:
					"# Samba through a guitarist's ears\n\nStart from the surdo: beat 2 is the heavy one. The thumb answers it, and the fingers fill the 16ths in between.\n",
			},
			{
				name: "cadence.alphatex",
				content:
					'\\tempo 90 . :2 (D4 F4 A4 B4) { ch "Dm6" } (D4 F#4 A4 C5) { ch "D7" } | (G3 Bb3 D4 F4) { ch "Gm7" } (A3 C#4 E4 G4) { ch "A7" } |\n',
			},
		],
		blocks: [
			{ type: "text", title: "Overview", file: "overview.md" },
			{ type: "score", title: "Minor cadence (study example)", file: "cadence.alphatex" },
			{ type: "audio", title: "Hear the cadence", file: "cadence.alphatex" },
			{ type: "link", title: "Groove", entity: { collection: "studies", id: "study-partido-alto" } },
		],
		uncertainty:
			"No source cited: the traits summarize common descriptions of samba and are not a definitive account of the style.",
	},
];

import type { Genre, Reference, Skill, Song } from "../domain/index.ts";
import { parseGenre } from "../domain/index.ts";
import { formatChord, type MusicI18nPreferences, parseChord } from "../i18n/index.ts";
import { getPresetGroove, PRESET_GROOVES, type RhythmGrid } from "../rhythm/index.ts";

export interface GenreHarmonyChordStep {
	readonly roman: string;
	readonly chordSymbol: string;
	readonly functionLabel: string;
	readonly midiNotes: readonly number[];
}

export interface GenreHarmonyTemplateSpec {
	readonly id: string;
	readonly name: string;
	readonly key: string;
	readonly steps: readonly GenreHarmonyChordStep[];
	readonly notes: string;
}

export interface GenreBatidaBeat {
	readonly label: string;
	readonly kind: "rest" | "hit" | "p";
}

export interface CuratedGenreLens {
	readonly id: string;
	readonly name: string;
	readonly tagline: string;
	readonly signatureGrooveId: string;
	readonly signatureGrooveTitle: string;
	readonly signatureGrooveSubtitle: string;
	readonly signatureGrooveBpm: number;
	readonly batidaPreview: readonly GenreBatidaBeat[];
	readonly harmonyTemplates: readonly GenreHarmonyTemplateSpec[];
	readonly interpretationTraits: readonly string[];
	readonly productionTraits: readonly string[];
	readonly linkedSkillIds: readonly string[];
	readonly notes: string;
}

export interface ResolvedGenreHarmonyStep {
	readonly roman: string;
	readonly chordSymbol: string;
	readonly localizedChord: string;
	readonly functionLabel: string;
	readonly midiNotes: readonly number[];
}

export interface ResolvedGenreHarmonyTemplate {
	readonly id: string;
	readonly name: string;
	readonly key: string;
	readonly steps: readonly ResolvedGenreHarmonyStep[];
	readonly notes: string;
}

export interface ResolvedGenreLens {
	readonly genre: Genre;
	readonly tagline: string;
	readonly signatureGrooveId: string;
	readonly signatureGrooveTitle: string;
	readonly signatureGrooveSubtitle: string;
	readonly signatureGrooveBpm: number;
	readonly groove: RhythmGrid | undefined;
	readonly batidaPreview: readonly GenreBatidaBeat[];
	readonly harmonyTemplates: readonly ResolvedGenreHarmonyTemplate[];
	readonly interpretationTraits: readonly string[];
	readonly productionTraits: readonly string[];
	readonly songs: readonly Song[];
	readonly references: readonly Reference[];
	readonly linkedSkills: readonly Skill[];
}

export const CURATED_GENRE_LENSES: readonly CuratedGenreLens[] = [
	{
		id: "bossa-nova",
		name: "Bossa Nova",
		tagline: "Syncopated 2/4 · Extended harmony · Intimate voice leading",
		signatureGrooveId: "bossa-nova-batida",
		signatureGrooveTitle: "Batida João Gilberto (2/4)",
		signatureGrooveSubtitle: "Thumb (p) steady on beats 1 & 2 · Fingers (i-m-a) syncopated across the barline",
		signatureGrooveBpm: 92,
		batidaPreview: [
			{ label: "p+ima", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "p", kind: "p" },
			{ label: "ima", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
		],
		harmonyTemplates: [
			{
				id: "bossa-wave-opening",
				name: "Characteristic Bossa Chromatic Descent",
				key: "D",
				steps: [
					{ roman: "Imaj7", chordSymbol: "Dmaj7", functionLabel: "Tonic color", midiNotes: [50, 57, 61, 66] },
					{ roman: "♭vi°7", chordSymbol: "Bbdim7", functionLabel: "Chromatic pass", midiNotes: [46, 55, 61, 64] },
					{ roman: "ii7/IV", chordSymbol: "Am7", functionLabel: "Smooth inner", midiNotes: [45, 55, 60, 64] },
					{ roman: "V7(♭9)", chordSymbol: "D7(b9)", functionLabel: "Secondary pull", midiNotes: [50, 54, 60, 63] },
				],
				notes: "Core traits: common-tone retention on the B string, descending chromatic bass lines, 6/9 & maj7 tonics, and tritone substitutions (♭II7 → I).",
			},
			{
				id: "bossa-tritone-sub",
				name: "ii7 – ♭II7 – Imaj7 Turnaround",
				key: "C",
				steps: [
					{ roman: "ii7", chordSymbol: "Dm7", functionLabel: "Predominant", midiNotes: [50, 57, 60, 65] },
					{ roman: "♭II7", chordSymbol: "Db7", functionLabel: "Tritone sub", midiNotes: [49, 56, 59, 65] },
					{ roman: "Imaj7", chordSymbol: "Cmaj7", functionLabel: "Warm resolution", midiNotes: [48, 55, 59, 64] },
					{ roman: "VI7", chordSymbol: "A7", functionLabel: "V7/ii cycle", midiNotes: [45, 55, 61, 64] },
				],
				notes: "Smooth half-step bass descent (D → Db → C) keeping the F–B tritone resolving inward to E–C.",
			},
		],
		interpretationTraits: [
			"Phrasing: Vocal sits slightly behind the guitar pulse with minimal vibrato and conversational diction.",
			"Right hand: Relaxed nylon-string pluck; let inner voices ring without harsh attack.",
		],
		productionTraits: [
			"Nylon Guitar Mix: Warm 12th-fret condenser mic, gentle dynamic cut at 250–350 Hz to leave room for voice.",
			"Stereo & Room: Natural intimate room ambience rather than heavy compression or bright plate reverb.",
		],
		linkedSkillIds: [
			"triads-7th-chords",
			"bossa-batida-90",
			"thumb-bass-independence",
			"secondary-dominants",
			"tritone-substitution",
		],
		notes: "Rio de Janeiro late-1950s acoustic synthesis of Samba syncopation and cool jazz voice leading.",
	},
	{
		id: "samba",
		name: "Samba / Partido Alto",
		tagline: "Surdo beat-2 gravity · Tamborim telecoteco · Percussive violão",
		signatureGrooveId: "partido-alto",
		signatureGrooveTitle: "Partido Alto & Telecoteco (2/4)",
		signatureGrooveSubtitle: "Muted beat 1, open surdo beat 2 · Anticipated 16th-note accents across barlines",
		signatureGrooveBpm: 98,
		batidaPreview: [
			{ label: "p", kind: "p" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
			{ label: "x", kind: "rest" },
			{ label: "p", kind: "p" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
			{ label: "ima", kind: "hit" },
		],
		harmonyTemplates: [
			{
				id: "samba-minor-cadence",
				name: "Samba de Raiz Minor Cadence",
				key: "Dm",
				steps: [
					{ roman: "i6", chordSymbol: "Dm6", functionLabel: "Minor tonic", midiNotes: [50, 57, 59, 65] },
					{ roman: "V7/iv", chordSymbol: "D7", functionLabel: "Pull to iv", midiNotes: [50, 57, 60, 66] },
					{ roman: "iv7", chordSymbol: "Gm7", functionLabel: "Subdominant", midiNotes: [55, 58, 62, 65] },
					{ roman: "V7(♭9)", chordSymbol: "A7(b9)", functionLabel: "Dominant turn", midiNotes: [45, 55, 58, 61] },
				],
				notes: "Strong bass pickup into beat 2; secondary dominants prepare iv and V with crisp rhythmic stabs.",
			},
		],
		interpretationTraits: [
			"Pulse: Feel the open surdo weight on beat 2; keep 16th-note swing subtle and buoyant, never rigid.",
			"Bass movement: Walk chord tones on the thumb to connect harmonic changes into the downbeat.",
		],
		productionTraits: [
			"Low end: High-pass acoustic guitar gently around 90 Hz so surdo and 7-string baixaria stay defined.",
			"Percussion: Preserve transient snap on tamborim and pandeiro; avoid over-limiting.",
		],
		linkedSkillIds: ["bossa-batida-90", "thumb-bass-independence", "secondary-dominants"],
		notes: "Rooted in Rio rodas de samba with conversational call-and-response and strong beat-2 bounce.",
	},
	{
		id: "choro",
		name: "Choro",
		tagline: "Rondo A–B–A–C–A · Counterpoint baixaria · Agile 16th phrasing",
		signatureGrooveId: "samba-telecoteco",
		signatureGrooveTitle: "Choro 2/4 & Baixaria Drive",
		signatureGrooveSubtitle:
			"Continuous 16th-note melodic lines answered by 7-string chromatic bass counter-melodies",
		signatureGrooveBpm: 104,
		batidaPreview: [
			{ label: "p", kind: "p" },
			{ label: "ima", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
			{ label: "p", kind: "p" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
			{ label: "p", kind: "p" },
		],
		harmonyTemplates: [
			{
				id: "choro-modulating-turn",
				name: "Choro Secondary Dominant Chain",
				key: "C",
				steps: [
					{ roman: "I", chordSymbol: "C", functionLabel: "Home tonic", midiNotes: [48, 55, 60, 64] },
					{ roman: "V7/ii", chordSymbol: "A7", functionLabel: "Tonicize ii", midiNotes: [45, 55, 61, 64] },
					{ roman: "ii7", chordSymbol: "Dm7", functionLabel: "Supertonic", midiNotes: [50, 57, 60, 65] },
					{ roman: "V7", chordSymbol: "G7", functionLabel: "Cadential V7", midiNotes: [43, 53, 59, 62] },
				],
				notes: "Classic Pixinguinha / Jacob do Bandolim rondo harmony modulating to relative minor or subdominant.",
			},
		],
		interpretationTraits: [
			"Articulation: Crisp staccato-legato contrast on 16th-note melodies; answer phrase endings with baixaria.",
			"Form awareness: Track A–B–A–C–A key centers cleanly so modulations feel inevitable.",
		],
		productionTraits: [
			"Acoustic balance: Keep cavaquinho rhythmic sparkle tucked beside lead mandolin/flute and warm nylon bass.",
		],
		linkedSkillIds: ["treble-clef-reading", "walking-bass-guitar", "secondary-dominants"],
		notes: "Brazil's first urban instrumental genre, uniting European dance forms with Afro-Brazilian syncopation.",
	},
	{
		id: "classical-guitar",
		name: "Classical Guitar",
		tagline: "Violão erudito · Polyphonic p-i-m-a · Dynamic tone colors",
		signatureGrooveId: "baiao",
		signatureGrooveTitle: "p-i-m-a Arpeggio & Independent Voices",
		signatureGrooveSubtitle: "Planted right-hand preparation · Melodic cantabile over sustained bass counterpoint",
		signatureGrooveBpm: 84,
		batidaPreview: [
			{ label: "p", kind: "p" },
			{ label: "i", kind: "hit" },
			{ label: "m", kind: "hit" },
			{ label: "a", kind: "hit" },
			{ label: "m", kind: "hit" },
			{ label: "i", kind: "hit" },
			{ label: "p", kind: "p" },
			{ label: "m", kind: "hit" },
		],
		harmonyTemplates: [
			{
				id: "classical-minor-cadence",
				name: "Classical Minor Cadence (Villa-Lobos / Brouwer)",
				key: "Em",
				steps: [
					{ roman: "i", chordSymbol: "Em", functionLabel: "Open E tonic", midiNotes: [40, 52, 55, 59] },
					{ roman: "iv", chordSymbol: "Am", functionLabel: "Subdominant", midiNotes: [45, 52, 57, 60] },
					{ roman: "V7", chordSymbol: "B7", functionLabel: "Leading tone D#", midiNotes: [47, 54, 57, 63] },
					{ roman: "i", chordSymbol: "Em", functionLabel: "Resolution", midiNotes: [40, 52, 55, 59] },
				],
				notes: "Exploits open bass strings (E2, A2, D3) with smooth left-hand shifts and ponticello/tasto color changes.",
			},
		],
		interpretationTraits: [
			"Tone color: Shift right hand between sul tasto (warm, over fingerboard) and sul ponticello (bright, near bridge).",
			"Voice separation: Balance thumb bass slightly below top-voice melody so polyphony breathes.",
		],
		productionTraits: [
			"Recording: Stereo small-diaphragm pair or single warm condenser 40–60 cm out to capture wood resonance without boom.",
		],
		linkedSkillIds: ["classical-pima-arpeggios", "treble-clef-reading", "voice-leading-common-tones"],
		notes: "Standard notation with p-i-m-a right-hand fingerings and left-hand position marks.",
	},
	{
		id: "jazz",
		name: "Jazz",
		tagline: "ii–V–I voice leading · Shell voicings · Swing & modal color",
		signatureGrooveId: "bossa-nova-batida",
		signatureGrooveTitle: "Guide-Tone Comping & Syncopated Pulse",
		signatureGrooveSubtitle: "3rd and 7th guide tones connect smoothly across ii–V–I cycles in all 12 keys",
		signatureGrooveBpm: 112,
		batidaPreview: [
			{ label: "LH", kind: "p" },
			{ label: "·", kind: "rest" },
			{ label: "RH", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "LH", kind: "p" },
			{ label: "·", kind: "rest" },
			{ label: "·", kind: "rest" },
			{ label: "RH", kind: "hit" },
		],
		harmonyTemplates: [
			{
				id: "jazz-ii-v-i",
				name: "Major ii7 – V7 – Imaj7 – VI7",
				key: "F",
				steps: [
					{ roman: "ii7", chordSymbol: "Gm7", functionLabel: "Predominant", midiNotes: [55, 58, 62, 65] },
					{ roman: "V7", chordSymbol: "C7", functionLabel: "Dominant", midiNotes: [48, 58, 64, 67] },
					{ roman: "Imaj7", chordSymbol: "Fmaj7", functionLabel: "Tonic", midiNotes: [53, 57, 60, 64] },
					{ roman: "VI7", chordSymbol: "D7", functionLabel: "Turnaround", midiNotes: [50, 54, 60, 66] },
				],
				notes: "Practice in Tom da semana's key with rootless 3–7–9–5 voicings on piano or drop-2 shapes on guitar.",
			},
		],
		interpretationTraits: [
			"Guide tones: Target the 3rd or 7th of each chord on strong beats when improvising or comping.",
			"Space: Leave rhythmic breathing room between comping hits so the pulse swings forward.",
		],
		productionTraits: [
			"Dynamics: Preserve wide acoustic crest factor; avoid squashing ride cymbal and upright bass.",
		],
		linkedSkillIds: [
			"triads-7th-chords",
			"tritone-resolution",
			"secondary-dominants",
			"piano-shell-voicings",
			"cadence-ear-recognition",
		],
		notes: "Functional and modal jazz vocabulary shared directly with Bossa Nova and MPB harmony.",
	},
];

export function createStarterGenres(now = new Date().toISOString()): Genre[] {
	return CURATED_GENRE_LENSES.map((lens) =>
		parseGenre({
			id: lens.id,
			name: lens.name,
			rhythmPatternIds: [lens.signatureGrooveId],
			harmonyTemplates: lens.harmonyTemplates.map((tpl) => ({
				id: tpl.id,
				name: tpl.name,
				romanNumerals: tpl.steps.map((step) => step.roman),
				notes: tpl.notes,
			})),
			songIds: [],
			referenceIds: [],
			interpretationTraits: [...lens.interpretationTraits],
			productionTraits: [...lens.productionTraits],
			notes: lens.notes,
			createdAt: now,
			updatedAt: now,
		}),
	);
}

function localizeChordSymbol(raw: string, i18n?: MusicI18nPreferences): string {
	if (i18n === undefined) {
		return raw;
	}

	const parsed = parseChord(raw);

	if (parsed === null) {
		return raw;
	}

	return formatChord(parsed, {
		noteNaming: i18n.noteNaming,
		style: i18n.chordStyle,
	});
}

export function resolveGenreLens(input: {
	readonly genre: Genre;
	readonly songs: readonly Song[];
	readonly references: readonly Reference[];
	readonly skills: readonly Skill[];
	readonly i18n?: MusicI18nPreferences;
}): ResolvedGenreLens {
	const { genre, songs, references, skills, i18n } = input;

	const curated =
		CURATED_GENRE_LENSES.find((lens) => lens.id === genre.id) ??
		CURATED_GENRE_LENSES.find((lens) => lens.name.toLowerCase() === genre.name.toLowerCase());

	const signatureGrooveId = curated?.signatureGrooveId ?? genre.rhythmPatternIds[0] ?? "bossa-nova-batida";
	const groove = getPresetGroove(signatureGrooveId) ?? PRESET_GROOVES[0];

	const matchingSongs = songs.filter((song) => song.genreIds.includes(genre.id) || genre.songIds.includes(song.id));

	const matchingReferences = references.filter(
		(ref) => ref.genreIds.includes(genre.id) || genre.referenceIds.includes(ref.id),
	);

	const linkedSkillIds = curated?.linkedSkillIds ?? [];

	const linkedSkills =
		linkedSkillIds.length > 0 ? skills.filter((skill) => linkedSkillIds.includes(skill.id)) : skills.slice(0, 4);

	const harmonyTemplates: ResolvedGenreHarmonyTemplate[] =
		curated !== undefined
			? curated.harmonyTemplates.map((tpl) => ({
					id: tpl.id,
					name: tpl.name,
					key: tpl.key,
					notes: tpl.notes,
					steps: tpl.steps.map((step) => ({
						roman: step.roman,
						chordSymbol: step.chordSymbol,
						localizedChord: localizeChordSymbol(step.chordSymbol, i18n),
						functionLabel: step.functionLabel,
						midiNotes: step.midiNotes,
					})),
				}))
			: genre.harmonyTemplates.map((tpl) => ({
					id: tpl.id,
					name: tpl.name,
					key: "C",
					notes: tpl.notes ?? "",
					steps: tpl.romanNumerals.map((roman) => ({
						roman,
						chordSymbol: roman,
						localizedChord: roman,
						functionLabel: "",
						midiNotes: [60, 64, 67],
					})),
				}));

	return {
		genre,
		tagline: curated?.tagline ?? genre.notes ?? genre.name,
		signatureGrooveId,
		signatureGrooveTitle: curated?.signatureGrooveTitle ?? groove?.name ?? "Signature Groove",
		signatureGrooveSubtitle: curated?.signatureGrooveSubtitle ?? groove?.description ?? "",
		signatureGrooveBpm: curated?.signatureGrooveBpm ?? groove?.defaultBpm ?? 92,
		groove,
		batidaPreview: curated?.batidaPreview ?? [
			{ label: "p+ima", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "p", kind: "p" },
			{ label: "ima", kind: "hit" },
			{ label: "·", kind: "rest" },
			{ label: "ima", kind: "hit" },
		],
		harmonyTemplates,
		interpretationTraits:
			genre.interpretationTraits.length > 0 ? genre.interpretationTraits : (curated?.interpretationTraits ?? []),
		productionTraits: genre.productionTraits.length > 0 ? genre.productionTraits : (curated?.productionTraits ?? []),
		songs: matchingSongs,
		references: matchingReferences,
		linkedSkills,
	};
}

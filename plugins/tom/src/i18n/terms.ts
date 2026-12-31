import type { BilingualStudyMode, MusicTerm, MusicTermCategory, UiLocale } from "./types.ts";

export interface FormatTermOptions {
	readonly locale?: UiLocale;
	readonly bilingualMode?: BilingualStudyMode;
	readonly separator?: string;
}

const RAW_TERMS = [
	// Theory
	{
		id: "secondary-dominant",
		category: "theory",
		en: "Secondary dominant",
		"pt-BR": "Dominante secundário",
	},
	{
		id: "voice-leading",
		category: "theory",
		en: "Voice leading",
		"pt-BR": "Condução de vozes",
	},
	{
		id: "tritone-substitution",
		category: "theory",
		en: "Tritone substitution",
		"pt-BR": "Substituição trítona",
	},
	{
		id: "half-diminished",
		category: "theory",
		en: "Half-diminished",
		"pt-BR": "Meio-diminuto",
	},
	{
		id: "diminished-seventh",
		category: "theory",
		en: "Diminished seventh",
		"pt-BR": "Sétima diminuta",
	},
	{
		id: "major-seventh",
		category: "theory",
		en: "Major seventh",
		"pt-BR": "Sétima maior",
	},
	{
		id: "dominant-seventh",
		category: "theory",
		en: "Dominant seventh",
		"pt-BR": "Sétima da dominante",
	},
	{
		id: "chord-inversion",
		category: "theory",
		en: "Chord inversion",
		"pt-BR": "Inversão de acorde",
	},
	{
		id: "modal-interchange",
		category: "theory",
		en: "Modal interchange",
		"pt-BR": "Empréstimo modal",
	},
	{
		id: "modulation",
		category: "theory",
		en: "Modulation",
		"pt-BR": "Modulação",
	},
	{
		id: "cadence",
		category: "theory",
		en: "Cadence",
		"pt-BR": "Cadência",
	},
	{
		id: "turnaround",
		category: "theory",
		en: "Turnaround",
		"pt-BR": "Retorno harmônico",
	},
	{
		id: "roman-numeral-analysis",
		category: "theory",
		en: "Roman numeral analysis",
		"pt-BR": "Análise em graus romanos",
	},
	{
		id: "key-signature",
		category: "theory",
		en: "Key signature",
		"pt-BR": "Armadura de clave",
	},
	{
		id: "scale-degree",
		category: "theory",
		en: "Scale degree",
		"pt-BR": "Grau da escala",
	},
	{
		id: "arpeggio",
		category: "theory",
		en: "Arpeggio",
		"pt-BR": "Arpejo",
	},
	{
		id: "voicing",
		category: "theory",
		en: "Voicing",
		"pt-BR": "Abertura de acorde",
	},
	{
		id: "guide-tones",
		category: "theory",
		en: "Guide tones",
		"pt-BR": "Notas-guia",
	},

	// Rhythm
	{
		id: "syncopation",
		category: "rhythm",
		en: "Syncopation",
		"pt-BR": "Síncope",
	},
	{
		id: "downbeat",
		category: "rhythm",
		en: "Downbeat",
		"pt-BR": "Tempo forte",
	},
	{
		id: "off-beat",
		category: "rhythm",
		en: "Off-beat",
		"pt-BR": "Contratempo",
	},
	{
		id: "upbeat",
		category: "rhythm",
		en: "Upbeat",
		"pt-BR": "Tempo fraco",
	},
	{
		id: "anacrusis",
		category: "rhythm",
		en: "Anacrusis",
		"pt-BR": "Anacruse",
	},
	{
		id: "polyrhythm",
		category: "rhythm",
		en: "Polyrhythm",
		"pt-BR": "Polirritmia",
	},
	{
		id: "subdivision",
		category: "rhythm",
		en: "Subdivision",
		"pt-BR": "Subdivisão",
	},
	{
		id: "time-signature",
		category: "rhythm",
		en: "Time signature",
		"pt-BR": "Fórmula de compasso",
	},
	{
		id: "triplet",
		category: "rhythm",
		en: "Triplet",
		"pt-BR": "Tercina",
	},
	{
		id: "swing-feel",
		category: "rhythm",
		en: "Swing feel",
		"pt-BR": "Suíngue",
	},
	{
		id: "clave",
		category: "rhythm",
		en: "Clave",
		"pt-BR": "Clave",
	},
	{
		id: "backbeat",
		category: "rhythm",
		en: "Backbeat",
		"pt-BR": "Contratempo de caixa",
	},

	// Practice & Performance
	{
		id: "sight-reading",
		category: "practice",
		en: "Sight-reading",
		"pt-BR": "Leitura à primeira vista",
	},
	{
		id: "ear-training",
		category: "practice",
		en: "Ear training",
		"pt-BR": "Percepção musical",
	},
	{
		id: "fingering",
		category: "practice",
		en: "Fingering",
		"pt-BR": "Dedilhado",
	},
	{
		id: "capo",
		category: "practice",
		en: "Capo",
		"pt-BR": "Capotraste",
	},
	{
		id: "tempo-ladder",
		category: "practice",
		en: "Tempo ladder",
		"pt-BR": "Escada de andamento",
	},
	{
		id: "phrasing",
		category: "practice",
		en: "Phrasing",
		"pt-BR": "Fraseado",
	},
	{
		id: "dynamics",
		category: "practice",
		en: "Dynamics",
		"pt-BR": "Dinâmica",
	},
	{
		id: "articulation",
		category: "practice",
		en: "Articulation",
		"pt-BR": "Articulação",
	},
	{
		id: "intonation",
		category: "practice",
		en: "Intonation",
		"pt-BR": "Afinação",
	},
	{
		id: "vibrato",
		category: "practice",
		en: "Vibrato",
		"pt-BR": "Vibrato",
	},

	// Mixing & Production
	{
		id: "true-peak",
		category: "mixing",
		en: "True peak",
		"pt-BR": "Pico verdadeiro",
	},
	{
		id: "stereo-width",
		category: "mixing",
		en: "Stereo width",
		"pt-BR": "Largura estéreo",
	},
	{
		id: "loudness",
		category: "mixing",
		en: "Loudness (LUFS)",
		"pt-BR": "Volume percebido (LUFS)",
	},
	{
		id: "phase-correlation",
		category: "mixing",
		en: "Phase correlation",
		"pt-BR": "Correlação de fase",
	},
	{
		id: "dynamic-range",
		category: "mixing",
		en: "Dynamic range",
		"pt-BR": "Alcance dinâmico",
	},
	{
		id: "frequency-masking",
		category: "mixing",
		en: "Frequency masking",
		"pt-BR": "Mascaramento de frequências",
	},
	{
		id: "headroom",
		category: "mixing",
		en: "Headroom",
		"pt-BR": "Margem de ganho",
	},
	{
		id: "high-pass-filter",
		category: "mixing",
		en: "High-pass filter",
		"pt-BR": "Filtro passa-altas",
	},
	{
		id: "compression",
		category: "mixing",
		en: "Compression",
		"pt-BR": "Compressão",
	},
	{
		id: "reverb-tail",
		category: "mixing",
		en: "Reverb tail",
		"pt-BR": "Cauda de reverberação",
	},
] as const satisfies readonly MusicTerm[];

export type MusicTermId = (typeof RAW_TERMS)[number]["id"];

export const MUSIC_TERMS: readonly MusicTerm[] = RAW_TERMS;

const TERMS_BY_ID: ReadonlyMap<string, MusicTerm> = new Map(RAW_TERMS.map((term) => [term.id, term]));

export function getMusicTerm(id: string): MusicTerm | undefined {
	return TERMS_BY_ID.get(id);
}

export function listMusicTerms(category?: MusicTermCategory): readonly MusicTerm[] {
	if (category === undefined) {
		return MUSIC_TERMS;
	}

	return MUSIC_TERMS.filter((term) => term.category === category);
}

export function formatBilingualTerm(
	term: { readonly en: string; readonly "pt-BR": string },
	options?: FormatTermOptions,
): string {
	const locale: UiLocale = options?.locale ?? "en";
	const mode: BilingualStudyMode = options?.bilingualMode ?? "off";
	const separator = options?.separator ?? " / ";

	if (mode === "off") {
		return term[locale];
	}

	if (term.en === term["pt-BR"]) {
		return term.en;
	}

	if (mode === "pt-BR-en") {
		return `${term["pt-BR"]}${separator}${term.en}`;
	}

	return `${term.en}${separator}${term["pt-BR"]}`;
}

export function formatMusicTerm(id: MusicTermId, options?: FormatTermOptions): string {
	const term = TERMS_BY_ID.get(id);
	if (term === undefined) {
		return id;
	}

	return formatBilingualTerm(term, options);
}

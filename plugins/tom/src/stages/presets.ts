import type { FormHarmonicAnalysis, PitchRange, ScoreFormat, SongFocusClip, SongSection } from "../domain/index.ts";
import type { GuitarTuningId, GuitarVideoCallout } from "./guitar.ts";
import type { PianoWaitStep } from "./piano.ts";
import type { VocalLyricLine, VocalMelodyTarget } from "./vocal.ts";

export type StageKind = "guitar" | "piano" | "vocal";

export interface StageChatMessage {
	readonly id: string;
	readonly sender: "tom" | "you";
	readonly text: string;
}

export interface GuitarStagePreset {
	readonly title: string;
	readonly artist: string;
	readonly key: string;
	readonly tuning: GuitarTuningId;
	readonly capo: number;
	readonly bpmTarget: number;
	readonly bpmCurrent: number;
	readonly durationSec: number;
	readonly format: ScoreFormat;
	readonly scoreSource: string;
	readonly analysis: FormHarmonicAnalysis;
	readonly sections: readonly SongSection[];
	readonly focusClips: readonly SongFocusClip[];
	readonly callouts: readonly GuitarVideoCallout[];
	readonly barChords: Readonly<Record<number, string>>;
	readonly initialMessages: readonly StageChatMessage[];
}

export interface PianoStagePreset {
	readonly title: string;
	readonly artist: string;
	readonly key: string;
	readonly bpmTarget: number;
	readonly bpmCurrent: number;
	readonly durationSec: number;
	readonly format: ScoreFormat;
	readonly scoreSource: string;
	readonly romanNumeralsByBar: Readonly<Record<number, readonly string[]>>;
	readonly voiceLeadingHint: string;
	readonly focusClips: readonly SongFocusClip[];
	readonly waitSteps: readonly PianoWaitStep[];
	readonly initialMessages: readonly StageChatMessage[];
}

export interface VocalStagePreset {
	readonly title: string;
	readonly artist: string;
	readonly originalKey: string;
	readonly initialTranspose: number;
	readonly bpmTarget: number;
	readonly bpmCurrent: number;
	readonly durationSec: number;
	readonly format: ScoreFormat;
	readonly scoreSource: string;
	readonly originalMelodyLowMidi: number;
	readonly originalMelodyHighMidi: number;
	readonly defaultComfortRange: PitchRange;
	readonly focusClips: readonly SongFocusClip[];
	readonly lyricLines: readonly VocalLyricLine[];
	readonly melodyTargets: readonly VocalMelodyTarget[];
	readonly initialMessages: readonly StageChatMessage[];
}

export const GUITAR_STAGE_PRESET: GuitarStagePreset = {
	title: "Chega de Saudade",
	artist: "João Gilberto (YouTube cover)",
	key: "Dm",
	tuning: "standard",
	capo: 0,
	bpmTarget: 118,
	bpmCurrent: 92,
	durationSec: 121,
	format: "alphatex",
	scoreSource: `\\title "Chega de Saudade" \\artist "Tom Jobim" \\tempo 92
:4 (5.5{lf 1 rf 1} 5.3{lf 1 rf 2} 6.2{lf 2 rf 3} 5.1{lf 1 rf 4}) { ch "Dm7" } 5.3 6.2 5.1 |
:4 (5.6{lf 1 rf 1} 5.4{lf 2 rf 2} 6.3{lf 3 rf 3} 6.2{lf 4 rf 4}) { ch "A7(b13)" } 5.4 6.3 6.2 |
:4 (5.5{lf 2 rf 1} 7.4{lf 4 rf 2} 4.3{lf 1 rf 3} 6.2{lf 3 rf 4}) { ch "Dm6" } 7.4 4.3 6.2 |
:4 (7.5{lf 3 rf 1} 6.4{lf 1 rf 2} 7.3{lf 4 rf 3} 6.2{lf 2 rf 4}) { ch "E7(b9)" } 6.4 7.3 6.2`,
	analysis: {
		form: "AB",
		keyCenter: "Dm",
		sections: [
			{
				label: "Bridge",
				startBar: 1,
				endBar: 4,
				romanNumerals: ["i7", "V7(b13)", "i6", "V7/V"],
			},
		],
		modulations: [],
		voiceLeading: [],
	},
	sections: [
		{ id: "intro", label: "Intro", startSec: 0, endSec: 14, startBar: 1, endBar: 1 },
		{ id: "verse-a", label: "Verse A", startSec: 14, endSec: 42, startBar: 1, endBar: 2 },
		{ id: "bridge", label: "Bridge 1–4", startSec: 42, endSec: 68, startBar: 1, endBar: 4 },
		{ id: "verse-b", label: "Verse B", startSec: 68, endSec: 98, startBar: 3, endBar: 4 },
		{ id: "outro", label: "Outro", startSec: 98, endSec: 121, startBar: 4, endBar: 4 },
	],
	focusClips: [
		{ id: "bridge-1-4", label: "Bridge 1–4", startBar: 1, endBar: 4, targetBpm: 118 },
		{ id: "turnaround-2-3", label: "A7(b13) → Dm6", startBar: 2, endBar: 3, targetBpm: 100 },
	],
	callouts: [
		{
			id: "bar-1",
			startBar: 1,
			endBar: 1,
			startSec: 0,
			endSec: 2.6,
			chord: "Dm7",
			title: "Bar 1 · Dm7",
			detail: "Fret 5 barre · Bossa batida (p-ima-p-ima)",
			fingers: [
				{ stringNumber: 5, fret: 5, finger: 1 },
				{ stringNumber: 4, fret: 7, finger: 3 },
				{ stringNumber: 3, fret: 5, finger: 1 },
				{ stringNumber: 2, fret: 6, finger: 2 },
			],
		},
		{
			id: "bar-2",
			startBar: 2,
			endBar: 2,
			startSec: 2.6,
			endSec: 5.2,
			chord: "A7(b13)",
			title: "Bar 2 · A7(b13)",
			detail: "Fret 5 thumb-bass · Bossa batida (p-ima-p-ima)",
			fingers: [
				{ stringNumber: 6, fret: 5, finger: 1 },
				{ stringNumber: 4, fret: 5, finger: 2 },
				{ stringNumber: 3, fret: 6, finger: 3 },
				{ stringNumber: 2, fret: 6, finger: 4 },
			],
		},
		{
			id: "bar-3",
			startBar: 3,
			endBar: 3,
			startSec: 5.2,
			endSec: 7.8,
			chord: "Dm6",
			title: "Bar 3 · Dm6",
			detail: "Keep F on string 2 fret 6 · drop B natural on string 3 fret 4",
			fingers: [
				{ stringNumber: 5, fret: 5, finger: 2 },
				{ stringNumber: 4, fret: 7, finger: 4 },
				{ stringNumber: 3, fret: 4, finger: 1 },
				{ stringNumber: 2, fret: 6, finger: 3 },
			],
		},
		{
			id: "bar-4",
			startBar: 4,
			endBar: 4,
			startSec: 7.8,
			endSec: 10.4,
			chord: "E7(b9)",
			title: "Bar 4 · E7(b9)",
			detail: "Diminished upper structure on frets 6–7 · soft thumb attack",
			fingers: [
				{ stringNumber: 5, fret: 7, finger: 3 },
				{ stringNumber: 4, fret: 6, finger: 1 },
				{ stringNumber: 3, fret: 7, finger: 4 },
				{ stringNumber: 2, fret: 6, finger: 2 },
			],
		},
	],
	barChords: {
		1: "Dm7",
		2: "A7(b13)",
		3: "Dm6",
		4: "E7(b9)",
	},
	initialMessages: [
		{
			id: "g1",
			sender: "you",
			text: "In bar 2 he grabs A on fret 5 instead of open A.",
		},
		{
			id: "g2",
			sender: "tom",
			text: "Updated bar 2 to 5 x 5 6 6 x (A7(b13)) and synced the fretboard and callout overlay so the bass moves cleanly into Dm6.",
		},
	],
};

export const PIANO_STAGE_PRESET: PianoStagePreset = {
	title: "Wave",
	artist: "Antônio Carlos Jobim (Piano Arrangement)",
	key: "D",
	bpmTarget: 132,
	bpmCurrent: 104,
	durationSec: 64,
	format: "musicxml",
	scoreSource: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>Wave</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>2</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <harmony><root><root-step>D</root-step></root><kind text="maj7">major-seventh</kind></harmony>
      <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>D</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
    <measure number="2">
      <harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind text="dim7">diminished-seventh</kind></harmony>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>B</step><alter>-1</alter><octave>2</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
    <measure number="3">
      <harmony><root><root-step>A</root-step></root><kind text="m7">minor-seventh</kind></harmony>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>A</step><octave>2</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
    <measure number="4">
      <harmony><root><root-step>D</root-step></root><kind text="7(b9)">dominant</kind></harmony>
      <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>D</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
  </part>
</score-partwise>`,
	romanNumeralsByBar: {
		1: ["Imaj7"],
		2: ["bvi°7 (passing)"],
		3: ["ii7/IV"],
		4: ["V7/IV"],
	},
	voiceLeadingHint: "Bass line: D3 → Bb2 (chromatic) → A2 → D3",
	focusClips: [
		{ id: "wave-bars-1-4", label: "Bars 1–4", startBar: 1, endBar: 4, targetBpm: 132 },
		{ id: "wave-dim-pass", label: "Passing Bb°7", startBar: 2, endBar: 3, targetBpm: 112 },
	],
	waitSteps: [
		{
			id: "step-1",
			bar: 1,
			beat: 1,
			timeSec: 0,
			chord: "Dmaj7",
			romanNumeral: "Imaj7",
			lhNotes: [50], // D3
			rhNotes: [61, 66, 69], // C#4, F#4, A4
			fingerings: { 50: "5", 61: "1", 66: "3", 69: "5" },
		},
		{
			id: "step-2",
			bar: 2,
			beat: 1,
			timeSec: 2.3,
			chord: "Bbdim7",
			romanNumeral: "bvi°7",
			lhNotes: [46], // Bb2
			rhNotes: [61, 64, 67], // C#4, E4, G4
			fingerings: { 46: "5", 61: "1", 64: "2", 67: "4" },
		},
		{
			id: "step-3",
			bar: 3,
			beat: 1,
			timeSec: 4.6,
			chord: "Am7",
			romanNumeral: "ii7/IV",
			lhNotes: [45], // A2
			rhNotes: [60, 64, 67], // C4, E4, G4
			fingerings: { 45: "5", 60: "1", 64: "3", 67: "5" },
		},
		{
			id: "step-4",
			bar: 4,
			beat: 1,
			timeSec: 6.9,
			chord: "D7(b9)",
			romanNumeral: "V7/IV",
			lhNotes: [50], // D3
			rhNotes: [60, 63, 66], // C4, Eb4, F#4
			fingerings: { 50: "5", 60: "1", 63: "2", 66: "4" },
		},
	],
	initialMessages: [
		{
			id: "p1",
			sender: "tom",
			text: "Wait Mode is active on Bars 1–4. Play the highlighted keys on your MIDI keyboard or click keys on-screen to advance beat by beat.",
		},
		{
			id: "p2",
			sender: "you",
			text: "Why does Jobim move from Dmaj7 into Bb°7 in bar 2?",
		},
		{
			id: "p3",
			sender: "tom",
			text: "Bb°7 acts as a chromatic passing diminished chord bridging Dmaj7 into Am7 (ii7/IV), keeping C# on top while the bass steps D3 → Bb2 → A2.",
		},
	],
};

export const VOCAL_STAGE_PRESET: VocalStagePreset = {
	title: "Águas de Março",
	artist: "Elis & Tom",
	originalKey: "Bb",
	initialTranspose: -2,
	bpmTarget: 124,
	bpmCurrent: 112,
	durationSec: 185,
	format: "alphatex",
	scoreSource: `\\title "Águas de Março" \\artist "Tom Jobim" \\tempo 112
:4 3.3 { ch "Bb" lyrics "É" } 3.3 { lyrics "pau," } 5.3 { lyrics "é" } 3.3 { lyrics "pe-dra" } |
:4 3.3 { ch "Bb/Ab" lyrics "É" } 5.3 { lyrics "o" } 3.3 { lyrics "fim" } 1.3 { lyrics "do" } |
:4 5.3 { ch "Gm6" lyrics "ca-" } 3.3 { lyrics "mi-" } 3.3 { lyrics "nho" } r |
:4 5.3 { ch "F7" lyrics "É" } 5.3 { lyrics "um" } 3.3 { lyrics "res-to" } 1.3 { lyrics "de" }`,
	originalMelodyLowMidi: 58, // Bb3
	originalMelodyHighMidi: 65, // F4
	defaultComfortRange: { low: "G2", high: "E4" },
	focusClips: [
		{ id: "verse-1", label: "Verse 1", startBar: 1, endBar: 2 },
		{ id: "verse-2", label: "Verse 2", startBar: 2, endBar: 4 },
	],
	lyricLines: [
		{
			id: "line-1",
			startBar: 1,
			endBar: 1,
			startSec: 0,
			endSec: 2.2,
			chords: "Bb/Ab Gm6",
			text: "É pau, é pedra, é o fim do caminho",
			words: [
				{ text: "É pau,", startSec: 0, endSec: 0.5 },
				{ text: "é pedra,", startSec: 0.5, endSec: 1.1 },
				{ text: "é o fim", startSec: 1.1, endSec: 1.6 },
				{ text: "do caminho", startSec: 1.6, endSec: 2.2 },
			],
		},
		{
			id: "line-2",
			startBar: 2,
			endBar: 2,
			startSec: 2.2,
			endSec: 4.5,
			chords: "Bb/F Cm7 F7(b9)",
			text: "É um resto de toco, é um pouco sozinho",
			words: [
				{ text: "É um resto", startSec: 2.2, endSec: 2.8 },
				{ text: "de toco,", startSec: 2.8, endSec: 3.4 },
				{ text: "é um pouco", startSec: 3.4, endSec: 3.9 },
				{ text: "sozinho", startSec: 3.9, endSec: 4.5 },
			],
		},
		{
			id: "line-3",
			startBar: 3,
			endBar: 3,
			startSec: 4.5,
			endSec: 6.8,
			chords: "Bb Bb/Ab",
			text: "É um caco de vidro, é a vida, é o sol",
			words: [
				{ text: "É um caco", startSec: 4.5, endSec: 5.1 },
				{ text: "de vidro,", startSec: 5.1, endSec: 5.7 },
				{ text: "é a vida,", startSec: 5.7, endSec: 6.2 },
				{ text: "é o sol", startSec: 6.2, endSec: 6.8 },
			],
		},
		{
			id: "line-4",
			startBar: 4,
			endBar: 4,
			startSec: 6.8,
			endSec: 9.2,
			chords: "Gm6 F7",
			text: "É a noite, é a morte, é o laço, é o anzol",
			words: [
				{ text: "É a noite,", startSec: 6.8, endSec: 7.4 },
				{ text: "é a morte,", startSec: 7.4, endSec: 8.0 },
				{ text: "é o laço,", startSec: 8.0, endSec: 8.6 },
				{ text: "é o anzol", startSec: 8.6, endSec: 9.2 },
			],
		},
	],
	melodyTargets: [
		{ startSec: 0, endSec: 1.5, midi: 60, syllable: "É pau" },
		{ startSec: 1.5, endSec: 3.2, midi: 62, syllable: "resto" },
		{ startSec: 3.2, endSec: 4.8, midi: 60, syllable: "toco" },
		{ startSec: 4.8, endSec: 6.4, midi: 58, syllable: "sozinho" },
	],
	initialMessages: [
		{
			id: "v1",
			sender: "tom",
			text: "Dropping 2 semitones to Ab keeps the phrase peaks inside your G2–E4 comfort range with formant preservation enabled.",
		},
		{
			id: "v2",
			sender: "you",
			text: "Switch to 25% guide vocal for the descending line on 'sozinho'.",
		},
		{
			id: "v3",
			sender: "tom",
			text: "Use the Vocals preset bar above to toggle Mute / 25% Guide / Full anytime while watching the live pitch contour.",
		},
	],
};

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	CONFIG_FILE_NAME,
	createDefaultTomConfig,
	expandHomePath,
	loadTomConfig,
	parseTomConfig,
	resolveStoragePaths,
	saveTomConfig,
} from "../src/config/index.ts";
import {
	assertHumanCompositionAuthorship,
	type Composition,
	DomainValidationError,
	type Drill,
	type EarDrill,
	type FormHarmonicAnalysis,
	type Genre,
	HumanAuthorshipError,
	type Instrument,
	type MixReport,
	type Motif,
	type PracticeLogEntry,
	parseComposition,
	parseMixReport,
	type Reference,
	type RhythmPattern,
	type Skill,
	type Song,
} from "../src/domain/index.ts";
import { createTomLibraryStore, PathSafetyError, sanitizeSlug, type TomLibraryStore } from "../src/store/index.ts";

const NOW = "2026-04-10T12:00:00.000Z";

function makeSampleAnalysis(): FormHarmonicAnalysis {
	return {
		form: "AABA",
		keyCenter: "F major",
		sections: [
			{
				label: "A",
				startBar: 1,
				endBar: 8,
				romanNumerals: ["Imaj7", "II7", "ii7", "bII7"],
				notes: "Chromatic tritone substitution into I",
			},
			{
				label: "B",
				startBar: 17,
				endBar: 32,
				romanNumerals: ["bIImaj7", "bV7", "bIIImaj7", "bVI7"],
			},
		],
		modulations: [
			{
				bar: 17,
				fromKey: "F major",
				toKey: "Gb major",
				pivot: "Common-tone chromatic mediant shift",
			},
		],
		voiceLeading: [
			{
				startBar: 5,
				endBar: 8,
				description: "Guide tones descend chromatically from F to E",
				voices: ["3rd -> 7th"],
			},
		],
	};
}

function makeSampleComposition(): Composition {
	return {
		id: "brisa-da-tarde",
		title: "Brisa da Tarde",
		intention: "Quiet nylon-string bossa study in D major",
		instrumentIds: ["nylon-classical-standard"],
		key: "D major",
		meter: "2/4",
		bpm: 112,
		originalVersion: {
			version: 1,
			createdAt: NOW,
			authorship: { author: "human", source: "human-written" },
			lyrics: "# Verso 1\nSol baixo na varanda\n",
			lyricsFile: "lyrics-v1.md",
			chordNotes: "D7M | E7(9) | Em7 | A7(b13)",
			melodyNotes: "Starts on F#4, descends stepwise to D4",
		},
		versions: [
			{
				version: 2,
				createdAt: "2026-04-11T15:30:00.000Z",
				authorship: { author: "human", source: "human-written" },
				lyrics: "# Verso 1\nSol baixo na varanda\nVento leve no violao\n",
				lyricsFile: "lyrics-v2.md",
				chordNotes: "D7M | E7(9) | Em7(9) | Eb7(#11)",
			},
			{
				version: 3,
				createdAt: "2026-04-12T10:00:00.000Z",
				authorship: {
					author: "human",
					source: "human-take-transcription",
					takeId: "take-01",
				},
				lyrics: "# Verso 1\nSol baixo na varanda\nVento leve no violao\n",
				lyricsFile: "lyrics-v3.md",
				melodyNotes: "Transcribed from take-01 vocal hum at 0:18",
			},
		],
		takes: [
			{
				id: "take-01",
				recordedAt: "2026-04-12T09:45:00.000Z",
				recordingPath: "compositions/brisa-da-tarde/take-01.wav",
				durationSec: 94.5,
				notes: "First full nylon + vocal hum take",
			},
		],
		mixBounces: [
			{
				id: "bounce-01",
				createdAt: "2026-04-13T18:00:00.000Z",
				bouncePath: "bounces/brisa-da-tarde-v1.wav",
				mixReportId: "brisa-mix-01",
			},
		],
		analysis: makeSampleAnalysis(),
		studyQuestions: [
			{
				id: "sq-01",
				question: "How does Eb7(#11) resolve cleanly back to D7M on classical guitar?",
				skillId: "tritone-substitution",
				resolved: false,
				createdAt: NOW,
			},
		],
		createdAt: NOW,
		updatedAt: "2026-04-13T18:00:00.000Z",
	};
}

describe("3-tier storage config", () => {
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(path.join(os.tmpdir(), "tom-config-test-"));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it("uses portable ~/... defaults and expands them cleanly at runtime", () => {
		const defaults = createDefaultTomConfig();
		assert.equal(defaults.storage.libraryDir, "~/Tom/library");
		assert.equal(defaults.storage.recordingsDir, "~/Tom/recordings");
		assert.equal(defaults.storage.cacheDir, "~/Tom/cache");

		const fakeHome = path.join(tempDir, "home");
		const resolved = resolveStoragePaths(defaults.storage, { homeDir: fakeHome });

		assert.equal(resolved.libraryDir, path.resolve(fakeHome, "Tom/library"));
		assert.equal(resolved.recordingsDir, path.resolve(fakeHome, "Tom/recordings"));
		assert.equal(resolved.cacheDir, path.resolve(fakeHome, "Tom/cache"));
		assert.equal(expandHomePath("~", fakeHome), path.resolve(fakeHome));
	});

	it("persists and reloads tom.config.json in libraryDir and falls back to defaults when missing", async () => {
		const libraryDir = path.join(tempDir, "library");
		const fallback = await loadTomConfig(libraryDir);
		assert.equal(fallback.storage.libraryDir, libraryDir);
		assert.equal(fallback.theme, "system");

		const custom = createDefaultTomConfig({
			storage: {
				libraryDir,
				recordingsDir: path.join(tempDir, "recordings"),
				cacheDir: path.join(tempDir, "cache"),
			},
			modules: {
				mixReports: false,
				motifs: false,
			},
			i18n: {
				locale: "pt-BR",
				noteConvention: "solfege",
				chordConvention: "brazilian",
				bilingualMode: { enabled: true, secondaryLocale: "en" },
			},
			theme: "dark",
		});

		await saveTomConfig(custom);

		const rawOnDisk = await readFile(path.join(libraryDir, CONFIG_FILE_NAME), "utf8");
		assert.ok(rawOnDisk.includes('"chordConvention": "brazilian"'));

		const reloaded = await loadTomConfig(libraryDir);
		assert.deepEqual(reloaded, custom);
	});

	it("rejects invalid config values and unsafe paths", () => {
		const valid = createDefaultTomConfig();

		assert.throws(
			() =>
				parseTomConfig({
					...valid,
					schemaVersion: 99,
				}),
			DomainValidationError,
		);

		assert.throws(
			() =>
				parseTomConfig({
					...valid,
					i18n: {
						...valid.i18n,
						bilingualMode: { enabled: true },
					},
				}),
			DomainValidationError,
		);

		assert.throws(
			() =>
				parseTomConfig({
					...valid,
					storage: {
						...valid.storage,
						libraryDir: "/tmp/bad\0path",
					},
				}),
			PathSafetyError,
		);
	});
});

describe("TomLibraryStore and all 13 domain schemas", () => {
	let tempDir: string;
	let store: TomLibraryStore;

	beforeEach(async () => {
		tempDir = await mkdtemp(path.join(os.tmpdir(), "tom-store-test-"));
		store = createTomLibraryStore(path.join(tempDir, "library"));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it("round-trips all 13 domain entities in merge-safe per-item folders and monthly JSONL logs", async () => {
		const instrument: Instrument = {
			id: "nylon-classical-standard",
			name: "Nylon classical guitar (Standard)",
			family: "guitar",
			tuning: "E A D G B E",
			strings: ["E2", "A2", "D3", "G3", "B3", "E4"],
			range: { low: "E2", high: "B5" },
			comfortRange: { low: "E2", high: "E5" },
			bindings: { micInputName: "USB Audio Interface Ch 1" },
			defaultStageLayers: ["standard", "tab", "fingerings", "chords"],
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveInstrument(instrument);
		assert.deepEqual(await store.getInstrument(instrument.id), instrument);
		assert.equal((await store.listInstruments({ family: "guitar" })).length, 1);
		assert.equal((await store.listInstruments({ family: "piano" })).length, 0);

		const song: Song = {
			id: "garota-de-ipanema",
			title: "Garota de Ipanema",
			artist: "Tom Jobim & Vinicius de Moraes",
			instrumentIds: [instrument.id],
			genreIds: ["bossa-nova"],
			state: "practicing",
			key: "F major",
			tuning: "E A D G B E",
			capo: 0,
			bpmTarget: 128,
			bpmCurrent: 108,
			bpmHistory: [
				{ date: "2026-04-09", bpm: 104 },
				{ date: "2026-04-10", bpm: 108 },
			],
			sourceUrl: "https://example.com/cover",
			sections: [{ id: "sec-a1", label: "A1", startSec: 0, endSec: 28.4, startBar: 1, endBar: 8 }],
			score: {
				format: "alphatex",
				fileName: "score.alphatex",
				syncPoints: [{ bar: 1, beat: 1, timeSec: 0.4 }],
			},
			focusClips: [{ id: "clip-bridge", label: "Bridge modulations", startBar: 17, endBar: 24, targetBpm: 116 }],
			verifiedBars: [1, 2, 3, 4],
			analysis: makeSampleAnalysis(),
			lastPracticedAt: NOW,
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveSong(song);
		await store.saveSongScore(song.id, "alphatex", '\\title "Garota de Ipanema"\n.\n1.6 3.5 | 1.6 3.5 |');
		await store.saveSongScore(song.id, "musicxml", '<score-partwise version="4.0"/>');

		assert.deepEqual(await store.getSong(song.id), song);
		assert.equal((await store.listSongs({ state: "practicing", genreId: "bossa-nova" })).length, 1);
		assert.equal((await store.listSongs({ state: "rusty" })).length, 0);
		assert.equal((await store.readSongScore(song.id, "alphatex"))?.includes("Garota de Ipanema"), true);
		assert.equal(await store.readSongScore(song.id, "musicxml"), '<score-partwise version="4.0"/>');

		const composition = makeSampleComposition();
		await store.saveComposition(composition);
		assert.deepEqual(await store.getComposition(composition.id), composition);
		assert.equal((await store.listCompositions()).length, 1);

		const compDir = path.join(store.rootDir, "compositions", composition.id);
		assert.equal(await readFile(path.join(compDir, "lyrics-v1.md"), "utf8"), composition.originalVersion.lyrics);
		assert.equal(await readFile(path.join(compDir, "lyrics-v2.md"), "utf8"), composition.versions[0]?.lyrics);
		assert.equal(await readFile(path.join(compDir, "lyrics-v3.md"), "utf8"), composition.versions[1]?.lyrics);

		const drill: Drill = {
			id: "giuliani-120-arpeggios",
			title: "Giuliani 120 Right-Hand Studies",
			category: "arpeggio",
			instrumentIds: [instrument.id],
			cycle12Keys: false,
			completedKeys: ["C major"],
			tempoLadder: { startBpm: 60, targetBpm: 108, stepBpm: 4, repsPerStep: 3 },
			repHistory: [{ date: "2026-04-10", key: "C major", bpm: 76, reps: 4, clean: true }],
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveDrill(drill);
		assert.deepEqual(await store.getDrill(drill.id), drill);
		assert.equal((await store.listDrills({ category: "arpeggio" })).length, 1);

		const earDrill: EarDrill = {
			id: "eq-midrange-cuts",
			title: "Midrange EQ Frequency Recognition",
			kind: "eq-frequency",
			targetFrequenciesHz: [250, 500, 1000, 2000],
			history: [{ date: "2026-04-10", score: 8, total: 10 }],
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveEarDrill(earDrill);
		assert.deepEqual(await store.getEarDrill(earDrill.id), earDrill);
		assert.equal((await store.listEarDrills({ kind: "eq-frequency" })).length, 1);

		const motif: Motif = {
			id: "choro-baixaria-c",
			title: "Descending 7-string Choro Baixaria",
			instrumentIds: [instrument.id],
			genreIds: ["choro"],
			originalKey: "C major",
			harmonicContext: "ii-V-I turnaround",
			practicedKeys: ["C major", "G major", "F major"],
			notation: "G3 F3 E3 D3 C3",
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveMotif(motif);
		assert.deepEqual(await store.getMotif(motif.id), motif);
		assert.equal((await store.listMotifs()).length, 1);

		const reference: Reference = {
			id: "getz-gilberto-1964",
			title: "Desafinado",
			artist: "Stan Getz & Joao Gilberto",
			purpose: "mix-reference",
			genreIds: ["bossa-nova"],
			analysis: makeSampleAnalysis(),
			notes: "Intimate dry vocal and nylon guitar balance",
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveReference(reference);
		assert.deepEqual(await store.getReference(reference.id), reference);
		assert.equal((await store.listReferences({ purpose: "mix-reference" })).length, 1);

		const skill: Skill = {
			id: "tritone-substitution",
			title: "Tritone Substitution",
			domain: "theory",
			status: "held",
			prerequisites: ["dominant-seventh-chords"],
			evidence: [
				{
					id: "ev-1",
					date: "2026-04-10",
					kind: "check",
					summary: "Voiced II7 -> bII7 -> Imaj7 in 4 keys cleanly",
				},
			],
			terms: {
				en: "Tritone substitution",
				"pt-BR": "SubV7 / Substituto de tritono",
			},
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveSkill(skill);
		assert.deepEqual(await store.getSkill(skill.id), skill);
		assert.equal((await store.listSkills({ domain: "theory", status: "held" })).length, 1);

		const genre: Genre = {
			id: "bossa-nova",
			name: "Bossa Nova",
			rhythmPatternIds: ["batida-joao-gilberto"],
			harmonyTemplates: [
				{
					id: "bossa-turnaround",
					name: "Chromatic Turnaround",
					romanNumerals: ["Imaj7", "VI7", "ii7", "bII7"],
				},
			],
			songIds: [song.id],
			referenceIds: [reference.id],
			interpretationTraits: ["Understated vocal dynamics", "Crisp syncopated thumb-chord independence"],
			productionTraits: ["Warm room ambience", "Uncompressed acoustic transient detail"],
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveGenre(genre);
		assert.deepEqual(await store.getGenre(genre.id), genre);
		assert.equal((await store.listGenres()).length, 1);

		const rhythmPattern: RhythmPattern = {
			id: "batida-joao-gilberto",
			name: "Batida Classica de Bossa Nova",
			meter: "2/4",
			subdivision: "sixteenth",
			bars: 2,
			bpmRange: { min: 96, max: 138 },
			lanes: [
				{ id: "thumb", label: "Thumb (p)", role: "bass", steps: [2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0] },
				{
					id: "chords",
					label: "Chords (i-m-a)",
					role: "comping",
					steps: [2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0],
				},
			],
			genreIds: [genre.id],
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveRhythmPattern(rhythmPattern);
		assert.deepEqual(await store.getRhythmPattern(rhythmPattern.id), rhythmPattern);
		assert.equal((await store.listRhythmPatterns()).length, 1);

		const logMarch: PracticeLogEntry = {
			id: "log-2026-03-31",
			date: "2026-03-31T19:00:00.000Z",
			durationMin: 35,
			instrumentId: instrument.id,
			weeklyKey: "F major",
			blocks: [{ kind: "song", itemId: song.id, label: "Garota de Ipanema", durationMin: 20, bpmAchieved: 100 }],
			endedOnEnjoyablePiece: true,
		};

		const logApril1: PracticeLogEntry = {
			id: "log-2026-04-10",
			date: "2026-04-10T18:30:00.000Z",
			durationMin: 40,
			instrumentId: instrument.id,
			weeklyKey: "F major",
			blocks: [
				{ kind: "drill", itemId: drill.id, label: "Giuliani arpeggios", durationMin: 15, bpmAchieved: 76 },
				{ kind: "song", itemId: song.id, label: "Garota de Ipanema", durationMin: 25, bpmAchieved: 108 },
			],
			endedOnEnjoyablePiece: true,
		};

		const logApril2: PracticeLogEntry = {
			id: "log-2026-04-11",
			date: "2026-04-11T09:15:00.000Z",
			durationMin: 20,
			instrumentId: "piano-61",
			blocks: [
				{ kind: "ear-drill", itemId: earDrill.id, label: "EQ ear check", durationMin: 20, checkPassed: true },
			],
			endedOnEnjoyablePiece: true,
		};

		await store.appendPracticeLog(logMarch);
		await store.appendPracticeLog(logApril1);
		await store.appendPracticeLog(logApril2);

		const aprilRaw = await readFile(path.join(store.rootDir, "practice", "2026-04.jsonl"), "utf8");
		assert.equal(aprilRaw.trim().split("\n").length, 2);

		assert.deepEqual(await store.listPracticeLogs({ month: "2026-03" }), [logMarch]);
		assert.deepEqual(await store.listPracticeLogs({ month: "2026-04" }), [logApril1, logApril2]);
		assert.deepEqual(await store.listPracticeLogs({ instrumentId: "piano-61" }), [logApril2]);

		assert.deepEqual(await store.listPracticeLogs({ from: "2026-04-01", to: "2026-04-10T23:59:59.000Z" }), [
			logApril1,
		]);

		const mixReport: MixReport = {
			id: "brisa-mix-01",
			bouncePath: "bounces/brisa-da-tarde-v1.wav",
			referencePath: "references/desafinado.wav",
			metrics: {
				integratedLufs: { value: -14.2, unit: "LUFS", provenance: "measured" },
				shortTermMaxLufs: { value: -11.4, unit: "LUFS", provenance: "measured" },
				truePeakDbtp: { value: -1.1, unit: "dBTP", provenance: "measured" },
				stereoCorrelation: { value: 0.72, provenance: "measured" },
				stereoWidth: { value: 0.48, provenance: "derived" },
				clippingDetected: { value: false, provenance: "measured" },
				dcOffsetDetected: { value: false, provenance: "measured" },
				spectrumBands: [
					{ frequencyHz: 250, levelDb: 3.4, kind: "resonance", provenance: "measured" },
					{ frequencyHz: 3150, levelDb: -2.1, kind: "dip", provenance: "estimate" },
				],
			},
			linkedStudyId: "eq-midrange-cuts",
			createdAt: NOW,
			updatedAt: NOW,
		};

		await store.saveMixReport(mixReport);
		assert.deepEqual(await store.getMixReport(mixReport.id), mixReport);
		assert.equal((await store.listMixReports()).length, 1);

		const visualHtml = "<div><h1>Circle of Fifths</h1></div>";
		await store.saveVisual("songs", song.id, "circle-of-fifths", visualHtml);
		assert.equal(await store.readVisual("songs", song.id, "circle-of-fifths"), visualHtml);
		assert.deepEqual(await store.listVisuals("songs", song.id), ["circle-of-fifths"]);
		await store.deleteVisual("songs", song.id, "circle-of-fifths");
		assert.equal(await store.readVisual("songs", song.id, "circle-of-fifths"), undefined);
		assert.deepEqual(await store.listVisuals("songs", song.id), []);
	});

	it("rejects MixReport metrics missing explicit provenance tags", () => {
		assert.throws(
			() =>
				parseMixReport({
					id: "bad-report",
					bouncePath: "bounces/test.wav",
					metrics: {
						integratedLufs: { value: -14, provenance: "guessed" },
						truePeakDbtp: { value: -1, provenance: "measured" },
						clippingDetected: { value: false, provenance: "measured" },
						spectrumBands: [],
					},
					createdAt: NOW,
					updatedAt: NOW,
				}),
			DomainValidationError,
		);
	});
});

describe("Human-only composition guardrail & v1 immutability", () => {
	let tempDir: string;
	let store: TomLibraryStore;

	beforeEach(async () => {
		tempDir = await mkdtemp(path.join(os.tmpdir(), "tom-guardrail-test-"));
		store = createTomLibraryStore(path.join(tempDir, "library"));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it("rejects AI-authored, AI-generated, and AI-suggested composition material", () => {
		assert.throws(
			() => assertHumanCompositionAuthorship({ author: "ai", source: "human-written" }, "authorship"),
			HumanAuthorshipError,
		);

		assert.throws(
			() => assertHumanCompositionAuthorship({ author: "assistant", source: "ai-generated" }, "authorship"),
			HumanAuthorshipError,
		);

		assert.throws(
			() => assertHumanCompositionAuthorship({ author: "human", source: "ai-suggested" }, "authorship"),
			HumanAuthorshipError,
		);

		const comp = makeSampleComposition();

		assert.throws(
			() =>
				parseComposition({
					...comp,
					versions: [
						{
							...comp.versions[0],
							suggestedLyrics: "AI line",
						},
					],
				}),
			HumanAuthorshipError,
		);

		assert.throws(
			() =>
				parseComposition({
					...comp,
					aiSuggestion: "Try a bridge in Bb",
				}),
			HumanAuthorshipError,
		);
	});

	it("allows human-take-transcription ONLY when referencing an existing recorded take", () => {
		const comp = makeSampleComposition();
		const parsed = parseComposition(comp);
		assert.equal(parsed.versions[1]?.authorship.source, "human-take-transcription");

		assert.throws(
			() => assertHumanCompositionAuthorship({ author: "human", source: "human-take-transcription" }, "authorship"),
			HumanAuthorshipError,
		);

		assert.throws(
			() =>
				parseComposition({
					...comp,
					versions: [
						{
							version: 2,
							createdAt: NOW,
							authorship: {
								author: "human",
								source: "human-take-transcription",
								takeId: "non-existent-take",
							},
							lyrics: "Transcribed",
							lyricsFile: "lyrics-v2.md",
						},
					],
				}),
			HumanAuthorshipError,
		);
	});

	it("enforces immutability of originalVersion (v1) and lyrics-v1.md once created", async () => {
		const comp = makeSampleComposition();
		await store.saveComposition(comp);

		const withV4: Composition = {
			...comp,
			versions: [
				...comp.versions,
				{
					version: 4,
					createdAt: "2026-04-14T12:00:00.000Z",
					authorship: { author: "human", source: "human-written" },
					lyrics: "# Verso 1\nSol baixo na varanda\nRefrao novo\n",
					lyricsFile: "lyrics-v4.md",
				},
			],
		};

		await store.saveComposition(withV4);
		assert.equal((await store.getComposition(comp.id))?.versions.length, 3);

		await assert.rejects(
			async () =>
				store.saveComposition({
					...withV4,
					originalVersion: {
						...withV4.originalVersion,
						lyrics: "# Verso 1\nEdited v1 lyrics\n",
					},
				}),
			HumanAuthorshipError,
		);

		await assert.rejects(
			async () =>
				store.saveComposition({
					...withV4,
					originalVersion: {
						...withV4.originalVersion,
						chordNotes: "Changed chords",
					},
				}),
			HumanAuthorshipError,
		);

		const v1Path = path.join(store.rootDir, "compositions", comp.id, "lyrics-v1.md");
		assert.equal(await readFile(v1Path, "utf8"), comp.originalVersion.lyrics);
	});
});

describe("Slug sanitization and path-traversal protection", () => {
	let tempDir: string;
	let store: TomLibraryStore;

	beforeEach(async () => {
		tempDir = await mkdtemp(path.join(os.tmpdir(), "tom-path-test-"));
		store = createTomLibraryStore(path.join(tempDir, "library"));
	});

	afterEach(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	it("sanitizes diacritics and punctuation into safe slugs", () => {
		assert.equal(sanitizeSlug("Garota de Ipanema — Versão 1!"), "garota-de-ipanema-versao-1");
		assert.equal(sanitizeSlug("  Águas de Março  "), "aguas-de-marco");
		assert.throws(() => sanitizeSlug("   !!!   "), PathSafetyError);
	});

	it("rejects path traversal in entity IDs, visual IDs, month filters, and tampered lyricsFile", async () => {
		await assert.rejects(async () => store.getSong("../escape"), PathSafetyError);
		await assert.rejects(async () => store.getSong("a/b"), PathSafetyError);
		await assert.rejects(async () => store.getSong(".."), PathSafetyError);
		await assert.rejects(async () => store.getSong(".hidden"), PathSafetyError);
		await assert.rejects(async () => store.saveVisual("songs", "valid-song", "../evil", "<svg/>"), PathSafetyError);
		await assert.rejects(async () => store.listPracticeLogs({ month: "../2026-04" }), PathSafetyError);

		const comp = makeSampleComposition();
		await store.saveComposition(comp);
		const compJsonPath = path.join(store.rootDir, "compositions", comp.id, "composition.json");

		const parsed = JSON.parse(await readFile(compJsonPath, "utf8")) as {
			originalVersion: { lyricsFile: string };
		};

		parsed.originalVersion.lyricsFile = "../../secret.md";
		await writeFile(compJsonPath, JSON.stringify(parsed, null, 2), "utf8");

		await assert.rejects(async () => store.getComposition(comp.id), PathSafetyError);
	});
});

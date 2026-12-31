import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDrill, parseMotif } from "../src/domain/index.ts";
import type { VocabularyMotif } from "../src/drills/index.ts";
import {
	advanceBackingLoopKey,
	buildKeyCadenceMidi,
	CANONICAL_EQ_BANDS_HZ,
	createBackingLoopState,
	createChordQualityPrompt,
	createEqFrequencyPrompt,
	createFunctionalDegreePrompt,
	createInitialEarStats,
	createTempoLadderState,
	evaluateKeyCycle,
	generate12KeyCycle,
	getTempoLadderSteps,
	gradeEarAnswer,
	markMotifKeyPracticed,
	playEarPromptAudio,
	recordTempoLadderRep,
	resetTempoLadderState,
	toDrillTempoLadderConfig,
	toEarDrillAttempt,
	toggleBackingLoop,
	toggleCompletedKey,
	transposeChordSymbol,
	transposeMotif,
} from "../src/drills/index.ts";
import type { MusicI18nPreferences } from "../src/i18n/index.ts";

const FIXTURE_DATE = "2026-06-01T10:00:00.000Z";

const BOSSA_MOTIF: VocabularyMotif = {
	id: "bossa-ii-v-i-enclosure",
	title: "ii–V–I descending enclosure",
	instrumentIds: ["nylon-guitar"],
	genreIds: [],
	originalKey: "D",
	harmonicContext: "ii7 → V7(b9) → Imaj7",
	practicedKeys: ["C", "G", "D", "F"],
	chordProgression: ["Em7", "A7(b9)", "Dmaj7"],
	defaultBpm: 104,
	instrumentLabel: "Guitar",
	alphaTex: `\\tempo 104
:8 7.2{ ch "Em7" } 5.2 4.3 5.3 7.3 5.3 4.4 5.4 |
:8 6.3{ ch "A7(b9)" } 5.3 4.4 5.4 7.4 5.4 4.5 5.5 |
:2 (5.5 7.4 6.3 7.2){ ch "D7M" } :2 r`,
	createdAt: FIXTURE_DATE,
	updatedAt: FIXTURE_DATE,
};

const CHORO_MOTIF: VocabularyMotif = {
	...BOSSA_MOTIF,
	id: "choro-baixaria-turnaround",
	title: "Choro baixaria turnaround",
	harmonicContext: "vi → V7/vi → vi/5 → V7/V",
	practicedKeys: ["D", "G"],
	chordProgression: ["Bm", "F#7/A#", "Bm/A", "E7/G#"],
	alphaTex: `:8 2.5{ ch "Bm" } 4.5 5.5 4.4 1.5{ ch "F#7/A#" } 4.5 2.4 4.4 |
:8 0.5{ ch "Bm/A" } 2.5 4.5 2.4 4.6{ ch "E7/G#" } 2.5 4.5 2.4`,
};

const BRAZILIAN_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

const INTERNATIONAL_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "international",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

const SOLFEGE_I18N: MusicI18nPreferences = {
	noteNaming: "solfege",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "unicode",
};

const GERMAN_I18N: MusicI18nPreferences = {
	noteNaming: "german",
	chordStyle: "international",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

describe("Phase 2 unit tests: Technique drills, 12-key cycle & Auto BPM tempo ladder", () => {
	it("generates 12-key cycles in all modes with regional i18n formatting", () => {
		const fifths = generate12KeyCycle("circle-of-fifths");

		assert.deepEqual(
			fifths.map((entry) => entry.key),
			["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F"],
		);

		const fourths = generate12KeyCycle("circle-of-fourths");

		assert.deepEqual(
			fourths.map((entry) => entry.key),
			["C", "F", "Bb", "Eb", "Ab", "Db", "Gb", "B", "E", "A", "D", "G"],
		);

		const chromaticFromD = generate12KeyCycle("chromatic", { startKey: "D" });
		assert.equal(chromaticFromD[0]?.key, "D");
		assert.equal(chromaticFromD.length, 12);

		const randA = generate12KeyCycle("random", { seed: 99 });
		const randB = generate12KeyCycle("random", { seed: 99 });

		assert.deepEqual(
			randA.map((e) => e.key),
			randB.map((e) => e.key),
		);

		assert.equal(new Set(randA.map((e) => e.key)).size, 12);

		const solfege = generate12KeyCycle("circle-of-fifths", { i18n: SOLFEGE_I18N });
		assert.equal(solfege[0]?.label, "Dó");
		assert.equal(solfege[1]?.label, "Sol");
		assert.equal(solfege[6]?.label, "Fá♯");

		const german = generate12KeyCycle("circle-of-fifths", { i18n: GERMAN_I18N });
		assert.equal(german[5]?.label, "H");
		assert.equal(german[10]?.label, "B");

		const summary = evaluateKeyCycle(fifths, ["C", "G", "Bb", "F"], "D");
		assert.equal(summary.heldCount, 4);
		assert.equal(summary.activeKey, "D");
		assert.equal(summary.entries[2]?.status, "now");
		assert.equal(summary.entries[0]?.status, "done");

		const updated = toggleCompletedKey(["C", "G"], "D");
		assert.deepEqual(updated, ["C", "G", "D"]);
		assert.deepEqual(toggleCompletedKey(updated, "G"), ["C", "D"]);
	});

	it("advances Auto BPM tempo ladder after N clean reps, handles misses, and matches Drill schema", () => {
		let state = createTempoLadderState({
			startBpm: 80,
			targetBpm: 96,
			stepBpm: 8,
			cleanRepsToAdvance: 3,
			dropBpmOnMiss: 4,
		});

		const r1 = recordTempoLadderRep(state, { clean: true, key: "D", date: "2026-06-01T10:00:00.000Z" });
		assert.equal(r1.advanced, false);
		assert.equal(r1.state.currentBpm, 80);
		assert.equal(r1.state.cleanStreak, 1);

		const r2 = recordTempoLadderRep(r1.state, { clean: true, key: "D", date: "2026-06-01T10:01:00.000Z" });
		assert.equal(r2.advanced, false);
		assert.equal(r2.state.cleanStreak, 2);

		const r3 = recordTempoLadderRep(r2.state, { clean: true, key: "D", date: "2026-06-01T10:02:00.000Z" });
		assert.equal(r3.advanced, true);
		assert.equal(r3.state.currentBpm, 88);
		assert.equal(r3.state.cleanStreak, 0);

		const miss = recordTempoLadderRep(r3.state, { clean: false, key: "D", date: "2026-06-01T10:03:00.000Z" });
		assert.equal(miss.dropped, true);
		assert.equal(miss.state.currentBpm, 84);
		assert.equal(miss.state.cleanStreak, 0);

		state = resetTempoLadderState(miss.state, false);
		assert.equal(state.currentBpm, 80);
		assert.equal(state.repHistory.length, 4);

		const steps = getTempoLadderSteps(state);

		assert.deepEqual(
			steps.map((s) => s.bpm),
			[80, 88, 96],
		);

		const parsed = parseDrill({
			id: "arpeggio",
			title: "Arpeggio",
			category: "arpeggio",
			instrumentIds: ["nylon-guitar"],
			cycle12Keys: true,
			completedKeys: [],
			createdAt: FIXTURE_DATE,
			updatedAt: FIXTURE_DATE,
			tempoLadder: toDrillTempoLadderConfig(state),
			repHistory: state.repHistory,
		});

		assert.equal(parsed.repHistory.length, 4);
		assert.equal(parsed.tempoLadder?.repsPerStep, 3);
	});
});

describe("Phase 2 unit tests: Functional & EQ-frequency ear training", () => {
	it("builds I-IV-V-I cadences, grades functional & EQ prompts, and tracks accuracy stats", () => {
		const cadence = buildKeyCadenceMidi("D");
		assert.equal(cadence.length, 4);
		assert.deepEqual(cadence[0], cadence[3]);

		const degPrompt = createFunctionalDegreePrompt("D", { promptIndex: 0, i18n: BRAZILIAN_I18N });
		assert.equal(degPrompt.options.length, 4);
		assert.ok(degPrompt.options.some((opt) => opt.id === degPrompt.correctOptionId));

		const chordPromptBr = createChordQualityPrompt("D", { promptIndex: 0, i18n: BRAZILIAN_I18N });
		assert.ok(chordPromptBr.options.some((opt) => opt.label.includes("G7M")));

		const chordPromptIntl = createChordQualityPrompt("D", { promptIndex: 0, i18n: INTERNATIONAL_I18N });
		assert.ok(chordPromptIntl.options.some((opt) => opt.label.includes("Gmaj7")));

		const eqPrompt = createEqFrequencyPrompt({ promptIndex: 0, targetFrequencyHz: 1000, gainDb: 6 });
		assert.equal(eqPrompt.targetFrequencyHz, 1000);
		assert.equal(eqPrompt.correctOptionId, "eq-1000");
		assert.equal(CANONICAL_EQ_BANDS_HZ.length, 7);

		// Headless Node environment has no AudioContext -> safe fallback
		const playback = playEarPromptAudio(eqPrompt);
		assert.equal(playback.played, false);
		assert.equal(playback.reason, "audio-unavailable");

		let stats = createInitialEarStats();
		const res1 = gradeEarAnswer(stats, degPrompt, degPrompt.correctOptionId);
		assert.equal(res1.correct, true);
		assert.equal(res1.stats.accuracyPercent, 100);
		assert.equal(res1.stats.currentStreak, 1);

		const wrongEqOption = eqPrompt.options.find((opt) => opt.id !== eqPrompt.correctOptionId);
		assert.ok(wrongEqOption !== undefined);
		const res2 = gradeEarAnswer(res1.stats, eqPrompt, wrongEqOption.id);
		assert.equal(res2.correct, false);
		assert.equal(res2.stats.accuracyPercent, 50);
		assert.equal(res2.stats.currentStreak, 0);
		assert.equal(res2.stats.bestStreak, 1);

		stats = res2.stats;
		const attempt = toEarDrillAttempt(stats, "2026-06-01T12:00:00.000Z");

		assert.deepEqual(attempt, {
			date: "2026-06-01T12:00:00.000Z",
			score: 1,
			total: 2,
		});
	});
});

describe("Phase 2 unit tests: Vocabulary motif transposition & backing-loop key cycling", () => {
	it("transposes motifs across 12 keys with Brazilian and International chord formatting", () => {
		const bossaMotif = BOSSA_MOTIF;
		const choroMotif = CHORO_MOTIF;

		// Validate schema compatibility with Motif domain entity
		const parsedMotif = parseMotif(bossaMotif);
		assert.equal(parsedMotif.originalKey, "D");

		// Transpose ii-V-I from D to F (flat key) in Brazilian & International styles
		const inFBr = transposeMotif(bossaMotif, "F", BRAZILIAN_I18N);
		assert.deepEqual(inFBr.chords, ["Gm7", "C7(b9)", "F7M"]);

		const inFIntl = transposeMotif(bossaMotif, "F", INTERNATIONAL_I18N);
		assert.deepEqual(inFIntl.chords, ["Gm7", "C7(b9)", "Fmaj7"]);
		assert.ok(inFIntl.alphaTex.includes('ch "Fmaj7"'));

		// Transpose slash chords (Choro baixaria from D to Eb -> +1 semitone, flat spelling)
		const choroInEb = transposeMotif(choroMotif, "Eb", BRAZILIAN_I18N);
		assert.deepEqual(choroInEb.chords, ["Cm", "G7/B", "Cm/Bb", "F7/A"]);

		// Half-diminished chord formatting difference
		assert.equal(transposeChordSymbol("Em7(b5)", "D", "C", BRAZILIAN_I18N), "Dø");
		assert.equal(transposeChordSymbol("Em7(b5)", "D", "C", INTERNATIONAL_I18N), "Dm7(b5)");

		const practiced = markMotifKeyPracticed(bossaMotif, "Bb");
		assert.ok(practiced.practicedKeys.includes("Bb"));

		let loop = createBackingLoopState({ cycleMode: "circle-of-fifths", startKey: "D", bpm: 104 });
		loop = toggleBackingLoop(loop, bossaMotif, "D");
		assert.equal(loop.playing, true);
		assert.equal(loop.currentKey, "D");

		loop = advanceBackingLoopKey(loop);
		assert.equal(loop.currentKey, "A");
		assert.equal(loop.completedLoops, 1);

		loop = toggleBackingLoop(loop, bossaMotif);
		assert.equal(loop.playing, false);
	});
});

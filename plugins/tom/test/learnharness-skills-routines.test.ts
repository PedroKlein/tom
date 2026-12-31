import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parseSkill, type Skill, type Song } from "../src/domain/index.ts";
import {
	applySkillTransition,
	buildDailyPracticePlan,
	CIRCLE_OF_FOURTHS_KEYS,
	computeMinimalDependencyTree,
	findRustySongs,
	getWeeklyKeyForDate,
	recomputeSkillStatuses,
	recordPracticeSession,
	SkillTransitionError,
} from "../src/learnharness/index.ts";
import { TomLibraryStore } from "../src/store/index.ts";

function makeSong(overrides: Partial<Song> & { readonly id: string; readonly title: string }): Song {
	const now = "2026-04-01T12:00:00.000Z";

	return {
		id: overrides.id,
		title: overrides.title,
		artist: overrides.artist ?? "Tom Jobim",
		instrumentIds: overrides.instrumentIds ?? ["guitar-nylon"],
		genreIds: overrides.genreIds ?? ["bossa-nova"],
		state: overrides.state ?? "playable",
		key: overrides.key ?? "D",
		bpmCurrent: overrides.bpmCurrent ?? 92,
		bpmTarget: overrides.bpmTarget ?? 118,
		bpmHistory: overrides.bpmHistory ?? [],
		sections: overrides.sections ?? [],
		focusClips: overrides.focusClips ?? [],
		verifiedBars: overrides.verifiedBars ?? [],
		...(overrides.lastPracticedAt !== undefined ? { lastPracticedAt: overrides.lastPracticedAt } : {}),
		createdAt: overrides.createdAt ?? now,
		updatedAt: overrides.updatedAt ?? now,
	};
}

function graphFixture(): Skill[] {
	const now = "2026-04-01T00:00:00.000Z";

	const seeds: readonly (readonly [string, readonly string[]])[] = [
		["triads-7th-chords", []],
		["tritone-resolution", ["triads-7th-chords"]],
		["deceptive-cadence", ["triads-7th-chords"]],
		["secondary-dominants", ["tritone-resolution", "deceptive-cadence"]],
	];

	return recomputeSkillStatuses(
		seeds.map(([id, prerequisites]) =>
			parseSkill({
				id,
				title: id,
				domain: "theory",
				status: "locked",
				prerequisites: [...prerequisites],
				evidence: [],
				terms: {},
				createdAt: now,
				updatedAt: now,
			}),
		),
	);
}

describe("LearnHarness skills graph & routines core", () => {
	it("enforces prerequisite gating and evidence-gated Held transitions on Skills Graph", () => {
		const skills = graphFixture();
		const triads = skills.find((s) => s.id === "triads-7th-chords");
		const tritone = skills.find((s) => s.id === "tritone-resolution");
		const secondary = skills.find((s) => s.id === "secondary-dominants");

		assert.equal(triads?.status, "ready");
		assert.equal(tritone?.status, "locked");
		assert.equal(secondary?.status, "locked");

		// Cannot mark Held without concrete evidence
		assert.throws(
			() =>
				applySkillTransition(skills, {
					skillId: "triads-7th-chords",
					targetStatus: "held",
				}),
			SkillTransitionError,
		);

		// Cannot move a locked skill to checking while prerequisites are unheld
		assert.throws(
			() =>
				applySkillTransition(skills, {
					skillId: "tritone-resolution",
					targetStatus: "checking",
				}),
			SkillTransitionError,
		);

		// Marking triads Held with concrete evidence unlocks tritone-resolution and deceptive-cadence
		const afterTriads = applySkillTransition(skills, {
			skillId: "triads-7th-chords",
			targetStatus: "held",
			evidence: {
				kind: "check",
				summary: "Spelled and played Dm7, G7, and Cmaj7 cleanly.",
			},
		});

		assert.equal(afterTriads.find((s) => s.id === "triads-7th-chords")?.status, "held");
		assert.equal(afterTriads.find((s) => s.id === "tritone-resolution")?.status, "ready");
		assert.equal(afterTriads.find((s) => s.id === "deceptive-cadence")?.status, "ready");
		assert.equal(afterTriads.find((s) => s.id === "secondary-dominants")?.status, "locked");

		// Minimal dependency tree skips already-held triads-7th-chords
		const tree = computeMinimalDependencyTree(afterTriads, "secondary-dominants");

		assert.deepEqual(
			tree.skippedHeld.map((s) => s.id),
			["triads-7th-chords"],
		);

		assert.deepEqual(
			tree.missingSteps.map((s) => s.id),
			["tritone-resolution", "deceptive-cadence", "secondary-dominants"],
		);
	});

	it("rotates Tom da semana deterministically across 12 Circle of Fourths keys per ISO week", () => {
		const seenKeys = new Set<string>();
		const base = Date.UTC(2026, 0, 5); // Monday of 2026-W02

		for (let week = 0; week < 12; week += 1) {
			const date = new Date(base + week * 7 * 86_400_000);
			const info = getWeeklyKeyForDate(date);
			seenKeys.add(info.key);
		}

		assert.equal(seenKeys.size, CIRCLE_OF_FOURTHS_KEYS.length);

		// Deterministic for same ISO week (Monday vs Friday of same week)
		const monday = getWeeklyKeyForDate("2026-04-06T09:00:00.000Z");
		const friday = getWeeklyKeyForDate("2026-04-10T18:00:00.000Z");
		assert.equal(monday.isoWeek, friday.isoWeek);
		assert.equal(monday.key, friday.key);
	});

	it("resurfaces rusty songs past threshold and builds full (30-40m) and short (15-20m) daily plans ending on an enjoyable piece", () => {
		const now = "2026-04-20T12:00:00.000Z";

		const songs: Song[] = [
			makeSong({
				id: "corcovado",
				title: "Corcovado",
				state: "playable",
				lastPracticedAt: "2026-03-25T12:00:00.000Z", // 26 days ago -> rusty
			}),
			makeSong({
				id: "wave",
				title: "Wave",
				state: "practicing",
				lastPracticedAt: "2026-04-18T12:00:00.000Z", // 2 days ago -> fresh
			}),
			makeSong({
				id: "desafinado",
				title: "Desafinado",
				state: "want-to-learn",
				lastPracticedAt: "2025-12-01T12:00:00.000Z", // want-to-learn ignored
			}),
		];

		const rusty = findRustySongs(songs, { now, thresholdDays: 14 });
		assert.equal(rusty.length, 1);
		const firstRusty = rusty[0];
		assert.ok(firstRusty !== undefined);
		assert.equal(firstRusty.songId, "corcovado");
		assert.equal(firstRusty.daysSincePracticed, 26);

		const skills = graphFixture();
		const fullPlan = buildDailyPracticePlan({ mode: "full", songs, skills, now });
		const shortPlan = buildDailyPracticePlan({ mode: "short", songs, skills, now });

		assert.ok(fullPlan.totalMinutes >= 30 && fullPlan.totalMinutes <= 40);
		assert.ok(shortPlan.totalMinutes >= 15 && shortPlan.totalMinutes <= 20);
		assert.equal(fullPlan.endsOnEnjoyablePiece, true);
		assert.equal(shortPlan.endsOnEnjoyablePiece, true);
		assert.equal(fullPlan.blocks.at(-1)?.isEnjoyableClosing, true);
		assert.equal(shortPlan.blocks.at(-1)?.isEnjoyableClosing, true);
	});

	it("persists automatic PracticeLogEntry to monthly practice/YYYY-MM.jsonl", async () => {
		const tempDir = await realpath(await mkdtemp(join(tmpdir(), "tom-practice-log-")));

		try {
			const store = new TomLibraryStore(tempDir);

			const entry = await recordPracticeSession(store, {
				date: "2026-04-15T19:30:00.000Z",
				instrumentId: "guitar-nylon",
				blocks: [
					{ kind: "rhythm", label: "Bossa batida 92 BPM", durationMin: 10, bpmAchieved: 92 },
					{
						kind: "song",
						itemId: "chega-de-saudade",
						label: "Chega de Saudade",
						durationMin: 15,
						bpmAchieved: 104,
					},
				],
				endedOnEnjoyablePiece: true,
			});

			assert.equal(entry.durationMin, 25);
			assert.ok(entry.weeklyKey !== undefined && entry.weeklyKey.length > 0);

			const jsonlPath = join(tempDir, "practice", "2026-04.jsonl");
			const raw = await readFile(jsonlPath, "utf8");
			assert.ok(raw.includes("Chega de Saudade"));

			const logs = await store.listPracticeLogs({ month: "2026-04" });
			assert.equal(logs.length, 1);
			assert.equal(logs[0]?.endedOnEnjoyablePiece, true);
		} finally {
			await rm(tempDir, { recursive: true, force: true });
		}
	});
});

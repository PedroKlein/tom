import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { TomApp, TomStudio } from "../contract.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { parseDrill } from "../src/domain/index.ts";
import { adaptTempoLadder } from "../src/drills/index.ts";
import { StudyStore } from "../src/library/index.ts";
import { seedPractice } from "./study-space-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

function restoreEnv(): void {
	if (PREV_LIBRARY_DIR === undefined) {
		delete process.env["TOM_LIBRARY_DIR"];
	} else {
		process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
	}
}

async function practiceLines(libraryDir: string): Promise<Record<string, unknown>[]> {
	const dir = join(libraryDir, "practice");
	const lines: Record<string, unknown>[] = [];

	for (const name of await readdir(dir)) {
		for (const line of (await readFile(join(dir, name), "utf8")).split("\n")) {
			if (line.trim().length > 0) {
				lines.push(JSON.parse(line) as Record<string, unknown>);
			}
		}
	}

	return lines;
}

describe("Tempo ladder adaptation from practice evidence", () => {
	it("moves the ladder only from clean evidence and steps smaller near a failed edge", () => {
		const ladder = { startBpm: 56, targetBpm: 64, stepBpm: 2, repsPerStep: 4 };

		assert.equal(adaptTempoLadder(ladder, { cleanBpms: [], failedBpms: [] }), undefined);
		assert.equal(adaptTempoLadder(ladder, { cleanBpms: [], failedBpms: [58, 60] }), undefined);
		assert.equal(adaptTempoLadder(ladder, { cleanBpms: [56], failedBpms: [] }), undefined);

		assert.deepEqual(adaptTempoLadder(ladder, { cleanBpms: [56, 58, 60], failedBpms: [64] }), {
			startBpm: 60,
			targetBpm: 64,
			stepBpm: 1,
			repsPerStep: 4,
		});

		assert.deepEqual(adaptTempoLadder(ladder, { cleanBpms: [60], failedBpms: [] }), {
			...ladder,
			startBpm: 60,
		});

		assert.equal(adaptTempoLadder(ladder, { cleanBpms: [90], failedBpms: [] })?.startBpm, 64);
	});
});

describe("Tom adaptation server: logged practice, proposals and routines", () => {
	it("appends real runs, proposes a revised ladder that changes nothing until accepted, and schedules plans only when turned on", async () => {
		const tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-adapt-")));
		const libraryDir = join(tempRoot, "library");
		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await seedPractice(libraryDir);

		const server = await testServer({ plugins: [ROOT] }, context);
		const studies = new StudyStore(libraryDir);

		try {
			const me = await owner(server, context);
			const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

			await client.root(async (ctx) => {
				const studio = await ctx.get(TomStudio, {});

				try {
					const startedAt = new Date(Date.now() - 5 * 60_000).toISOString();
					const run = { studyId: "study-technique", revision: "rev-1", startedAt, durationMin: 5 };

					const atStart = await studio.logPracticeRun({ ...run, runId: "a", bpm: 76, clean: true, reps: 5 }, ctx);
					assert.equal(atStart.proposed, undefined);

					const again = await studio.logPracticeRun({ ...run, runId: "a", bpm: 76, clean: true, reps: 5 }, ctx);
					assert.equal(again.duplicate, true);

					const missed = await studio.logPracticeRun({ ...run, runId: "b", bpm: 100, clean: false }, ctx);
					assert.equal(missed.proposed, undefined);

					const edge = await studio.logPracticeRun({ ...run, runId: "c", bpm: 92, clean: true, reps: 5 }, ctx);
					assert.deepEqual(edge.proposed, { studyId: "study-technique", revision: "rev-2" });

					const item = await studies.getStudy("study-technique");
					assert.ok(item !== undefined);
					assert.equal(item.acceptedRevision, "rev-1");
					assert.equal(item.pendingRevision, "rev-2");

					const proposal = item.revisions.find((revision) => revision.id === "rev-2");
					assert.ok(proposal !== undefined);
					assert.equal(proposal.creator.kind, "agent");
					assert.match(proposal.reason ?? "", /clean at 76, 92 BPM; not clean at 100 BPM/u);

					assert.deepEqual(
						proposal.evidenceRefs.map((ref) => [ref.kind, ref.source]),
						[
							["practice", "human-reported"],
							["practice", "human-reported"],
							["practice", "human-reported"],
						],
					);

					const accepted = await studies.readRevision("study-technique", "rev-1");
					const drillFile = accepted.files.find((file) => file.name === "drill.json");
					assert.ok(drillFile !== undefined);
					assert.equal(parseDrill(JSON.parse(drillFile.content)).tempoLadder?.startBpm, 76);

					await studio.acceptStudy({ id: "study-technique", expectedRevision: "rev-2" }, ctx);
					const revised = await studies.readRevision("study-technique", "rev-2");
					const revisedFile = revised.files.find((file) => file.name === "drill.json");
					assert.ok(revisedFile !== undefined);

					assert.deepEqual(parseDrill(JSON.parse(revisedFile.content)).tempoLadder, {
						startBpm: 92,
						targetBpm: 108,
						stepBpm: 4,
						repsPerStep: 5,
					});

					const take = await studio.logPracticeRun(
						{
							studyId: "study-rhythm",
							revision: "rev-1",
							runId: "take-1",
							startedAt,
							durationMin: 1.5,
							bpm: 90,
							take: { meanOffsetMs: 16, pocketPercent: 62, hits: 24 },
						},
						ctx,
					);

					assert.equal(take.proposed, undefined);

					await assert.rejects(
						studio.logPracticeRun({ ...run, studyId: "study-waiting", runId: "x", bpm: 80, clean: true }, ctx),
						/accepted revision/u,
					);

					assert.deepEqual(await studio.readRoutines({}, ctx), { weeklyPlan: false });
					const snapshot = await studio.refresh({}, ctx);

					assert.equal(
						snapshot.studies.some((study) => study.id.startsWith("weekly-plan-")),
						false,
					);

					await studio.setRoutines({ weeklyPlan: true }, ctx);

					const planned = (await studio.refresh({}, ctx)).studies.find((study) =>
						study.id.startsWith("weekly-plan-"),
					);

					assert.ok(planned !== undefined);
					assert.equal(planned.status, "proposed");
					assert.equal(planned.acceptedRevision, undefined);
					assert.deepEqual(await studio.proposeWeeklyPlan({}, ctx), {});
				} finally {
					studio.release();
				}
			}, context);

			const lines = await practiceLines(libraryDir);
			assert.equal(lines.length, 4);
			const measured = lines.find((line) => line["id"] === "run-app-take-1");
			assert.ok(measured !== undefined);
			assert.equal(measured["source"], "measured");
			const [block] = measured["blocks"] as [Record<string, unknown>];
			assert.deepEqual(block["failedBpms"], [90]);
			assert.equal(block["meanOffsetMs"], 16);

			assert.ok(
				lines
					.filter((line) => line["id"] !== "run-app-take-1")
					.every((line) => line["source"] === "human-reported"),
			);

			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);
			restoreEnv();
			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});

describe("Tom adapts after practice in Chromium", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-adapt-browser-")));
		libraryDir = join(tempRoot, "library");
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir }, theme: "light" }));
		await seedPractice(libraryDir);
		process.env["TOM_LIBRARY_DIR"] = libraryDir;

		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-nav-topic="partido-alto"]') !== null`);
	});

	after(async () => {
		await page.close(context);
		restoreEnv();
		await rm(tempRoot, { recursive: true, force: true });
	});

	it("logs reps on a ladder rung, shows the revised ladder beside the old one, and changes it only on Accept", async () => {
		await page.browser.click('[data-tom-nav="practice"]');
		await page.browser.wait(`document.querySelector('[data-tom-practice-empty="true"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-routines-state="off"]') !== null`);

		await page.browser.click('[data-tom-nav-topic="partido-alto"]');
		await page.browser.wait(`document.querySelector('[data-tom-rung="92"]') !== null`);
		await page.browser.click('[data-tom-rung="92"]');
		await page.browser.wait(`document.querySelector('[data-tom-ladder-log="92"]') !== null`);
		await page.browser.click('[data-tom-ladder-log="92"] [data-tom-log-clean="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-log-note="true"]')?.textContent?.includes('revised ladder') === true`,
		);

		await page.browser.click('[data-tom-nav="practice"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-revised-ladder="study-technique"] [data-tom-ladder="after"]') !== null`,
		);

		const ladders = await page.browser.evaluate<{ before: string; after: string }>(`(() => {
			const text = (which) => [...document.querySelectorAll('[data-tom-ladder="' + which + '"] .tom-mono')].map((el) => el.textContent).join(",");
			return { before: text("before"), after: text("after") };
		})()`);

		assert.deepEqual(ladders, { before: "76,84,92,100,108", after: "92,100,108" });
		assert.equal((await new StudyStore(libraryDir).getStudy("study-technique"))?.acceptedRevision, "rev-1");
		await page.browser.wait(`document.querySelector('[data-tom-practice-table] [data-tom-practice-row]') !== null`);

		await page.browser.click('[data-tom-ladder-accept="study-technique"]');
		await page.browser.wait(`document.querySelector('[data-tom-revised-ladder="study-technique"]') === null`);
		assert.equal((await new StudyStore(libraryDir).getStudy("study-technique"))?.acceptedRevision, "rev-2");

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("keeps weekly plans off until the person turns them on, and plans stay proposals", async () => {
		assert.equal(
			(await new StudyStore(libraryDir).listStudies()).items.some(
				(item) => item.kind === "plan" && item.id.startsWith("weekly-plan-"),
			),
			false,
		);

		await page.browser.click('[data-tom-routines-toggle="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-routines-state="on"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-next-step^="weekly-plan-"]') !== null`);

		const plan = (await new StudyStore(libraryDir).listStudies()).items.find((item) =>
			item.id.startsWith("weekly-plan-"),
		);

		assert.equal(plan?.status, "proposed");

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

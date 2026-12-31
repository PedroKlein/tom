import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";
import {
	addPinnedCommentToThread,
	assertAsyncOnlyMode,
	assignPracticeItemInThread,
	CollabModeError,
	CollabPermissionError,
	CollabStore,
	canPerformCollabAction,
	createDefaultCollabThreads,
	proposeTabEditInThread,
	resolveTabEditInThread,
	shareBandBundleInThread,
	verifySkillAsTeacherInThread,
} from "../src/collab/index.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { HumanAuthorshipError } from "../src/domain/index.ts";
import { createStarterSkills } from "../src/learnharness/index.ts";
import { TomLibraryStore } from "../src/store/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const shows = (text: string): string => `document.body.innerText.includes(${JSON.stringify(text)})`;

describe("Async collaboration domain, permissions, guardrail & persistence", () => {
	it("enforces strictly async mode (no live jamming)", () => {
		assert.equal(assertAsyncOnlyMode("async"), "async");
		assert.throws(() => assertAsyncOnlyMode("live"), CollabModeError);
		assert.throws(() => assertAsyncOnlyMode("realtime"), CollabModeError);
	});

	it("enforces the workspace role permission matrix across viewer, bandmate, teacher, editor, and owner", () => {
		// Viewer is strictly read-only
		assert.equal(canPerformCollabAction("viewer", "read"), true);
		assert.equal(canPerformCollabAction("viewer", "comment"), false);
		assert.equal(canPerformCollabAction("viewer", "propose-tab-edit"), false);
		assert.equal(canPerformCollabAction("viewer", "verify-skill"), false);
		assert.equal(canPerformCollabAction("viewer", "resolve-tab-edit"), false);

		// Bandmate can comment, propose tab edits, share bundles, but cannot verify skills or accept diffs
		assert.equal(canPerformCollabAction("bandmate", "comment"), true);
		assert.equal(canPerformCollabAction("bandmate", "propose-tab-edit"), true);
		assert.equal(canPerformCollabAction("bandmate", "share-bundle"), true);
		assert.equal(canPerformCollabAction("bandmate", "verify-skill"), false);
		assert.equal(canPerformCollabAction("bandmate", "assign-practice"), false);
		assert.equal(canPerformCollabAction("bandmate", "resolve-tab-edit"), false);

		// Teacher can assign Focus Clips/Drills and verify skills, but cannot mutate student's chart directly
		assert.equal(canPerformCollabAction("teacher", "comment"), true);
		assert.equal(canPerformCollabAction("teacher", "propose-tab-edit"), true);
		assert.equal(canPerformCollabAction("teacher", "assign-practice"), true);
		assert.equal(canPerformCollabAction("teacher", "verify-skill"), true);
		assert.equal(canPerformCollabAction("teacher", "resolve-tab-edit"), false);

		// Owner & Editor can accept/reject proposed tab diffs (human-accepted knowledge)
		assert.equal(canPerformCollabAction("owner", "resolve-tab-edit"), true);
		assert.equal(canPerformCollabAction("editor", "resolve-tab-edit"), true);
		assert.equal(canPerformCollabAction("owner", "verify-skill"), false);

		const thread = createDefaultCollabThreads()[0];
		assert.ok(thread !== undefined);
		const skills = createStarterSkills("2026-04-12T00:00:00.000Z");

		// Viewer cannot post a comment
		assert.throws(
			() =>
				addPinnedCommentToThread(thread, {
					itemId: thread.itemId,
					barNumber: 12,
					authorName: "@Lucas",
					authorRole: "viewer",
					text: "Should be blocked",
				}),
			CollabPermissionError,
		);

		// Bandmate can comment and propose a tab edit, but cannot verify a skill or accept a tab diff
		const withBandComment = addPinnedCommentToThread(thread, {
			itemId: thread.itemId,
			barNumber: 20,
			timestampSec: 70,
			authorName: "@Ana Silva",
			authorRole: "bandmate",
			text: "Bass enters on beat 1 here.",
		});

		assert.equal(withBandComment.comments.length, thread.comments.length + 1);

		const withBandProposal = proposeTabEditInThread(withBandComment, {
			itemId: thread.itemId,
			barNumber: 20,
			originalAlphaTex: "- E2 open",
			proposedAlphaTex: "+ E2 string 6 open with palm mute",
			note: "Tighter groove into chorus",
			proposedBy: "@Ana Silva",
			proposedByRole: "bandmate",
		});

		assert.equal(withBandProposal.tabEdits.length, thread.tabEdits.length + 1);

		assert.throws(
			() =>
				verifySkillAsTeacherInThread(withBandProposal, skills, {
					itemId: thread.itemId,
					skillId: "thumb-bass-independence",
					verifiedBy: "@Ana Silva",
					verifiedByRole: "bandmate",
					summary: "Not a teacher",
				}),
			CollabPermissionError,
		);

		// Teacher can assign a Focus Clip and verify a Skill to Held with teacher-verification evidence
		const withAssignment = assignPracticeItemInThread(withBandProposal, {
			itemId: thread.itemId,
			kind: "focus-clip",
			title: "Focus Clip: Bars 19–22",
			detail: "Loop at 76 BPM",
			startBar: 19,
			endBar: 22,
			targetBpm: 76,
			assignedBy: "@Prof. Marcos",
			assignedByRole: "teacher",
		});

		assert.equal(withAssignment.assignments.length, thread.assignments.length + 1);

		const verified = verifySkillAsTeacherInThread(withAssignment, skills, {
			itemId: thread.itemId,
			skillId: "thumb-bass-independence",
			verifiedBy: "@Prof. Marcos",
			verifiedByRole: "teacher",
			summary: "Clean thumb-bass independence on Take 03 bars 1–12 at 84 BPM.",
		});

		const updatedSkill = verified.skills.find((s) => s.id === "thumb-bass-independence");
		assert.ok(updatedSkill !== undefined);
		const firstEvidence = updatedSkill.evidence[0];
		assert.ok(firstEvidence !== undefined);
		assert.equal(updatedSkill.status, "held");
		assert.equal(firstEvidence.kind, "teacher-verification");
		assert.equal(firstEvidence.verifiedBy, "@Prof. Marcos");

		// Teacher cannot accept their own tab edit proposal
		const firstProposal = verified.thread.tabEdits[0];
		assert.ok(firstProposal !== undefined);

		assert.throws(
			() =>
				resolveTabEditInThread(verified.thread, {
					itemId: thread.itemId,
					proposalId: firstProposal.id,
					decision: "accepted",
					actorName: "@Prof. Marcos",
					actorRole: "teacher",
				}),
			CollabPermissionError,
		);

		// Owner can accept or keep-mine on proposed tab diffs
		const accepted = resolveTabEditInThread(verified.thread, {
			itemId: thread.itemId,
			proposalId: firstProposal.id,
			decision: "accepted",
			actorName: "You",
			actorRole: "owner",
		});

		assert.equal(accepted.tabEdits[0]?.status, "accepted");
	});

	it("rejects AI-authored or AI-suggested composition material in shared Composition Rooms", () => {
		const thread = createDefaultCollabThreads()[0];
		assert.ok(thread !== undefined);
		assert.equal(thread.itemKind, "composition");

		// Reject AI authorship on a comment
		assert.throws(
			() =>
				addPinnedCommentToThread(thread, {
					itemId: thread.itemId,
					barNumber: 8,
					authorName: "AI Assistant",
					authorRole: "bandmate",
					text: "Try this new chorus lyric",
					authorship: { author: "ai", source: "ai-generated" } as never,
				}),
			HumanAuthorshipError,
		);

		// Reject forbidden AI suggestion fields on a comment
		assert.throws(
			() =>
				addPinnedCommentToThread(thread, {
					itemId: thread.itemId,
					barNumber: 8,
					authorName: "@Ana Silva",
					authorRole: "bandmate",
					text: "Here is an idea",
					suggestedLyrics: "AI written verse",
				} as never),
			HumanAuthorshipError,
		);

		// Reject forbidden AI harmony suggestion on a tab edit proposal
		assert.throws(
			() =>
				proposeTabEditInThread(thread, {
					itemId: thread.itemId,
					barNumber: 14,
					originalAlphaTex: "- Am7",
					proposedAlphaTex: "+ F#m7(b5)",
					note: "AI reharmonization",
					proposedBy: "@Prof. Marcos",
					proposedByRole: "teacher",
					suggestedHarmony: "F#m7(b5) -> B7 -> Em7",
				} as never),
			HumanAuthorshipError,
		);
	});

	it("persists collab threads merge-safely in libraryDir/collab/<itemId>.json", async () => {
		const tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-collab-store-")));

		try {
			const libraryDir = join(tempRoot, "library");
			const collabStore = new CollabStore(libraryDir);
			const starter = createDefaultCollabThreads()[0];
			assert.ok(starter !== undefined);

			const withBundle = shareBandBundleInThread(starter, {
				itemId: starter.itemId,
				kind: "transposed-chart",
				title: "Wave — Thursday Roda in D",
				targetKey: "D",
				bpm: 118,
				stemsSummary: "6 synced stems",
				sharedBy: "@Ana Silva",
				sharedByRole: "bandmate",
			});

			await collabStore.saveThread(withBundle);

			const rawFile = await readFile(join(libraryDir, "collab", "sem-perdao.json"), "utf8");
			const parsed = JSON.parse(rawFile) as { mode: string; bandBundles: unknown[] };
			assert.equal(parsed.mode, "async");
			assert.equal(parsed.bandBundles.length, starter.bandBundles.length + 1);

			const reloaded = await collabStore.getThread("sem-perdao");
			assert.ok(reloaded !== undefined);
			assert.equal(reloaded.itemId, "sem-perdao");
			assert.equal(reloaded.bandBundles.length, starter.bandBundles.length + 1);

			const listed = await collabStore.listThreads();
			assert.equal(listed.length, 1);
		} finally {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});

describe("tom.app ~collab (AsyncCollabView) and ~drills (DrillsEarLabView) in Chromium", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-collab-browser-")));
		libraryDir = join(tempRoot, "library");

		const config = createDefaultTomConfig({
			storage: { libraryDir },
			modules: {
				drills: true,
				earTraining: true,
				motifs: true,
				skills: true,
			},
			i18n: {
				locale: "en",
				noteConvention: "letter",
				chordConvention: "brazilian",
				bilingualMode: { enabled: false },
			},
			theme: "light",
		});

		await saveTomConfig(config);

		const store = new TomLibraryStore(libraryDir);
		const collabStore = new CollabStore(libraryDir);

		for (const skill of createStarterSkills()) {
			await store.saveSkill(skill);
		}

		for (const thread of createDefaultCollabThreads()) {
			await collabStore.saveThread(thread);
		}

		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-view="home"]') !== null`);
	});

	after(async () => {
		await page.close(context);

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}

		if (tempRoot.length > 0) {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it("renders ~collab with Async and Human-authored badges, pins comments, enforces viewer read-only, accepts fingering diffs, and verifies skills as Teacher", async () => {
		await page.browser.click('[data-tom-nav="collab"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="collab"]') !== null`);

		// Verify badges render cleanly
		await page.browser.wait(
			`document.querySelector('[data-tom-badge="async-only"]')?.textContent?.includes("Async · No live jamming") === true`,
		);

		await page.browser.wait(
			`document.querySelector('[data-tom-badge="human-only"]')?.textContent?.includes("Human-authored · AI read-only") === true`,
		);

		// Post a bar-pinned comment as Owner
		await page.browser.type('[data-tom-comment-input="true"]', "Keep the bass note ringing into bar 17");
		await page.browser.click('[data-tom-comment-submit="true"]');
		await page.browser.wait(shows("Keep the bass note ringing into bar 17"));

		// Accept proposed fingering diff as Owner
		await page.browser.click('[data-tom-tab-accept="tab-edit-bar-14"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-tab-proposal="tab-edit-bar-14"]')?.getAttribute("data-tom-tab-status") === "accepted"`,
		);

		// Switch to Viewer role -> comment form becomes read-only
		await page.browser.evaluate(
			`(() => {
				const sel = document.querySelector('[data-tom-collab-role-select="true"]');
				if (!sel) { return; }
				const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set;
				setter?.call(sel, "viewer");
				sel.dispatchEvent(new Event("change", { bubbles: true }));
			})()`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-viewer-readonly="true"]') !== null`);

		// Switch to Teacher role -> verify a skill to Held
		await page.browser.evaluate(
			`(() => {
				const sel = document.querySelector('[data-tom-collab-role-select="true"]');
				if (!sel) { return; }
				const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set;
				setter?.call(sel, "teacher");
				sel.dispatchEvent(new Event("change", { bubbles: true }));
			})()`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-verify-skill-btn="true"]') !== null`);

		await page.browser.type(
			'[data-tom-verify-summary-input="true"]',
			"Take 03 bars 1–12 clean at 84 BPM with relaxed thumb pulse.",
		);

		await page.browser.click('[data-tom-verify-skill-btn="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-verify-badge="true"]')?.textContent?.includes("Verified → Held") === true`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-latest-verification="true"]') !== null`);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("routes ~drills (DrillsEarLabView) inside TomShell and renders both ~collab and ~drills cleanly in light (Papel Pólen) and dark (Jacarandá Night) themes", async () => {
		// Navigate to ~drills via TomShell sidebar
		await page.browser.click('[data-tom-nav="drills"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="drills"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-view="drills-ear-lab"]') !== null`);
		await page.browser.wait(shows("12-Key Cycle"));
		await page.browser.wait(shows("Ear Training"));

		// Verify Light theme background (Papel Pólen #f8f4ec)
		const lightBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(lightBg, "rgb(248, 244, 236)");

		// Switch to Dark theme (Jacarandá Night #141210)
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);

		const darkBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(darkBg, "rgb(20, 18, 16)");

		// Verify ~collab renders cleanly in dark mode
		await page.browser.click('[data-tom-nav="collab"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="collab"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-badge="async-only"]') !== null`);

		// Switch back to ~drills in dark mode
		await page.browser.click('[data-tom-nav="drills"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="drills"]') !== null`);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

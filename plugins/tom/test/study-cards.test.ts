import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import type { LearnerUpdateData, StudyItemData } from "../src/agent/schemas.ts";
import { canDecideLearnerUpdate, practiceRoute, studyCardState } from "../src/web/session/study-card-state.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));
const SHA = "a".repeat(64);

type Revision = StudyItemData["revisions"][number];

function revision(id: string, state: Revision["state"], creator: "agent" | "human" = "agent"): Revision {
	return {
		id,
		createdAt: "2026-06-01T10:00:00.000Z",
		creator: { kind: creator, ref: creator === "agent" ? "tom" : "person" },
		state,
		files: [{ name: "pattern.md", sha256: SHA }],
		blocks: [{ type: "text", file: "pattern.md" }],
		sourceIds: [],
		evidenceRefs: [],
	};
}

function study(revisions: Revision[], accepted?: string, pending?: string): StudyItemData {
	return {
		schemaVersion: 1,
		id: "partido-alto",
		kind: "rhythm",
		title: "Partido alto groove",
		purpose: "study",
		status: accepted !== undefined ? "accepted" : "proposed",
		instrumentIds: ["nylon"],
		skillIds: [],
		creator: { kind: "agent", ref: "tom" },
		origin: { request: "I want partido alto on nylon guitar" },
		revisions,
		...(accepted !== undefined ? { acceptedRevision: accepted } : {}),
		...(pending !== undefined ? { pendingRevision: pending } : {}),
		createdAt: "2026-06-01T10:00:00.000Z",
		updatedAt: "2026-06-01T10:00:00.000Z",
	};
}

describe("study card state", () => {
	it("offers decisions only on the item's pending proposed revision", () => {
		const fresh = studyCardState(study([revision("r1", "proposed")], undefined, "r1"), "r1");

		assert.deepEqual(fresh, {
			revisionState: "proposed",
			canDecide: true,
			acceptedNewer: false,
			isUpdate: false,
		});

		const update = studyCardState(study([revision("r1", "accepted"), revision("r2", "proposed")], "r1", "r2"), "r2");
		assert.equal(update.canDecide, true);
		assert.equal(update.isUpdate, true);

		const superseded = studyCardState(
			study([revision("r1", "superseded"), revision("r2", "accepted", "human")], "r2"),
			"r1",
		);

		assert.equal(superseded.canDecide, false);
		assert.equal(superseded.acceptedNewer, true);

		const dropped = studyCardState(study([revision("r1", "dropped")]), "r1");
		assert.equal(dropped.canDecide, false);
		assert.equal(dropped.revisionState, "dropped");

		const accepted = studyCardState(study([revision("r1", "accepted")], "r1"), "r1");
		assert.equal(accepted.canDecide, false);
		assert.equal(accepted.acceptedNewer, false);
		assert.equal(accepted.isUpdate, false);

		const stale = studyCardState(
			study([revision("r1", "proposed"), revision("r2", "proposed")], undefined, "r2"),
			"r1",
		);

		assert.equal(stale.canDecide, false);

		assert.equal(studyCardState(study([revision("r1", "proposed")]), "gone").revisionState, "missing");
	});

	it("decides learner updates only while proposed and routes practice targets", () => {
		const base = { state: "proposed" } as LearnerUpdateData;
		assert.equal(canDecideLearnerUpdate(base), true);
		assert.equal(canDecideLearnerUpdate({ ...base, state: "accepted" }), false);
		assert.equal(canDecideLearnerUpdate({ ...base, state: "dropped" }), false);
		assert.deepEqual(practiceRoute("rhythm-lab", "groove", "rev-2"), ["~rhythm", "groove"]);

		assert.deepEqual(practiceRoute("guitar-stage", "arpeggio", "rev-1"), [
			"~stage",
			"guitar",
			"study",
			"arpeggio",
			"rev-1",
		]);

		assert.deepEqual(practiceRoute("vocal-stage", "breath", "rev-3"), [
			"~stage",
			"vocal",
			"study",
			"breath",
			"rev-3",
		]);
	});
});

const HARNESS = `import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, MenuBookIcon } from "@earendil-works/pi-roam/v1/web";
import { type JSX, useState } from "react";
import { tomPlugin } from "./plugin.ts";
import { LearnerUpdateCard, PracticeOpenCard, StudyProposalCard } from "./src/web/session/StudyCards.tsx";
import "./src/web/theme/tokens.css";

const TestApp = tomPlugin.app("study-test");
const testMessages = tomPlugin.messages({ en: { app: "Tom Study Cards Test" } });
const SHA = "a".repeat(64);
const STAMP = "2026-06-01T10:00:00.000Z";

function rev(id, state, extra = {}) {
	return {
		id,
		createdAt: STAMP,
		creator: { kind: "agent", ref: "tom" },
		state,
		files: [{ name: "pattern.md", sha256: SHA }],
		blocks: [{ type: "rhythm-grid", file: "pattern.md" }],
		sourceIds: ["src-1"],
		evidenceRefs: [
			{ kind: "practice", id: "log-1", source: "measured", note: "56 and 60 BPM clean" },
			{ kind: "probe", id: "probe-1", source: "human-reported" },
			{ kind: "skill", id: "syncopation", source: "agent-inferred" },
		],
		uncertainty: "Thumb pattern varies by region.",
		...extra,
	};
}

function item(id, revisions, accepted, pending) {
	return {
		schemaVersion: 1,
		id,
		kind: "rhythm",
		title: "Groove " + id,
		purpose: "study",
		status: accepted ? "accepted" : "proposed",
		instrumentIds: [],
		skillIds: [],
		creator: { kind: "agent", ref: "tom" },
		origin: { request: "I want partido alto on nylon guitar" },
		revisions,
		...(accepted ? { acceptedRevision: accepted } : {}),
		...(pending ? { pendingRevision: pending } : {}),
		createdAt: STAMP,
		updatedAt: STAMP,
	};
}

const INITIAL = {
	fresh: item("fresh", [rev("r1", "proposed")], undefined, "r1"),
	update: item("update", [rev("r1", "accepted"), rev("r2", "proposed", { basedOn: "r1", reason: "Slower start after your log" })], "r1", "r2"),
	conflict: item("conflict", [rev("r1", "proposed")], undefined, "r1"),
};

function Harness(): JSX.Element {
	const [studies, setStudies] = useState(INITIAL);
	const [calls, setCalls] = useState([]);
	const [theme, setTheme] = useState("light");
	const [learner, setLearner] = useState({
		schemaVersion: 1,
		id: "lu-1",
		change: { target: "goals", goals: [{ id: "g1", text: "Play partido alto at 70 BPM", status: "active", priority: "high", createdAt: STAMP }] },
		expectedRevision: 0,
		reason: "You asked for a samba goal",
		evidenceRefs: [{ kind: "goal", id: "g0", source: "human-reported" }],
		agentRef: "tom",
		state: "proposed",
		createdAt: STAMP,
	});
	const log = (entry) => setCalls((prev) => [...prev, entry]);
	const patch = (id, fn) => setStudies((prev) => ({ ...prev, [id]: fn(prev[id]) }));

	const actions = {
		accept: async (input) => {
			log({ method: "accept", input });
			if (input.id === "conflict") {
				await new Promise((resolve) => setTimeout(resolve, 400));
				throw new Error("Conflict: revision r1 is no longer pending");
			}
			patch(input.id, (s) => ({
				...s,
				status: "accepted",
				acceptedRevision: input.expectedRevision,
				pendingRevision: undefined,
				revisions: s.revisions.map((r) =>
					r.id === input.expectedRevision ? { ...r, state: "accepted" } : r.state === "accepted" ? { ...r, state: "superseded" } : r,
				),
			}));
		},
		drop: async (input) => {
			log({ method: "drop", input });
		},
		edit: async (input) => {
			log({ method: "edit", input });
			patch(input.id, (s) => ({
				...s,
				acceptedRevision: "r3",
				pendingRevision: undefined,
				revisions: [
					...s.revisions.map((r) => ({ ...r, state: "superseded" })),
					{ ...rev("r3", "accepted"), creator: { kind: "human", ref: "person" } },
				],
			}));
		},
		read: async (input) => {
			log({ method: "read", input });
			return {
				files: [{ name: "pattern.md", content: "| x . x x |\\nthumb on 1 and 2" }],
				sources: [{ id: "src-1", url: "https://example.org/partido-alto", note: "Partido alto primer", accessedAt: "2026-05-30" }],
				changedFiles: ["pattern.md"],
				diffFromAccepted: [
					{ name: "pattern.md", change: "changed", lines: [{ op: "same", text: "| x . x x |" }, { op: "remove", text: "64 BPM" }, { op: "add", text: "56 BPM" }] },
				],
			};
		},
	};

	return (
		<div className="tom-root" data-tom-theme={theme} style={{ padding: "16px", overflow: "auto", display: "flex", flexDirection: "column", gap: "14px", maxWidth: "760px" }}>
			<button type="button" data-test-theme="dark" onClick={() => setTheme("dark")}>Dark</button>
			<span data-test-calls={JSON.stringify(calls)} />
			{Object.values(studies).map((s) => (
				<StudyProposalCard key={s.id} study={s} revisionId={s.id === "update" ? "r2" : "r1"} actions={actions} theme={theme} />
			))}
			<LearnerUpdateCard
				update={learner}
				theme={theme}
				decide={async (input) => {
					log({ method: "decideLearnerUpdate", input });
					setLearner((prev) => ({ ...prev, state: input.action === "accept" ? "accepted" : "dropped", decision: { by: "person", at: "2026-06-02" } }));
				}}
			/>
			<PracticeOpenCard
				data={{ studyId: "fresh", revision: "r1", title: "Groove fresh", target: "rhythm-lab", instrumentId: "nylon", instrumentName: "Nylon guitar" }}
				theme={theme}
				onOpen={(segment) => log({ method: "open", input: segment })}
			/>
		</div>
	);
}

export default defineFacet((_host, self) => {
	appView(self, { id: TestApp, title: testMessages.message("app"), icon: MenuBookIcon, component: Harness });
	self.contribute(Translations, testMessages.translations);
});
`;

interface Call {
	readonly method: string;
	readonly input: unknown;
}

describe("study proposal cards in Chromium", { skip: BROWSER_SKIP }, () => {
	let harnessDir = "";
	let page: OpenedPage;

	const calls = async (): Promise<Call[]> =>
		JSON.parse(
			await page.browser.evaluate<string>(
				`document.querySelector("[data-test-calls]")?.getAttribute("data-test-calls") ?? "[]"`,
			),
		) as Call[];

	before(async () => {
		harnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-study-cards-")));
		await cp(join(TOM_ROOT, "src"), join(harnessDir, "src"), { recursive: true });
		await cp(join(TOM_ROOT, "contract.ts"), join(harnessDir, "contract.ts"));
		await cp(join(TOM_ROOT, "messages.ts"), join(harnessDir, "messages.ts"));

		await writeFile(
			join(harnessDir, "plugin.ts"),
			`import { plugin } from "@earendil-works/pi-roam/v1";\nexport const tomPlugin = plugin("pedroklein.tom-study-cards-test");\n`,
		);

		await writeFile(
			join(harnessDir, "package.json"),
			JSON.stringify({ name: "tom-study-cards-test", version: "0.1.0", private: true, type: "module" }),
		);

		await writeFile(join(harnessDir, "README.md"), "# Tom study cards test\n");

		await writeFile(
			join(harnessDir, "plugin.json"),
			JSON.stringify({
				name: "pedroklein.tom-study-cards-test",
				title: "Tom Study Cards Test",
				description: "Browser harness for Tom's study proposal cards.",
				version: "0.1.0",
			}),
		);

		await writeFile(join(harnessDir, "web.tsx"), HARNESS);

		page = await openPage({ plugins: [harnessDir], as: owner, viewport: DESKTOP }, context);
		await page.open("/?app=pedroklein.tom-study-cards-test.study-test");
		await page.browser.wait(`document.querySelector('[data-tom-study-card="fresh"]') !== null`);
	});

	after(async () => {
		await page.close(context);
		if (harnessDir.length > 0) {
			await rm(harnessDir, { recursive: true, force: true });
		}
	});

	it("shows provenance, then sources, diff and preview on demand, and accepts the pending revision", async () => {
		const fresh = '[data-tom-study-card="fresh"]';

		assert.equal(
			await page.browser.evaluate<string>(`document.querySelector('${fresh}').dataset.tomStudyState`),
			"proposed",
		);

		assert.deepEqual(
			await page.browser.evaluate<string[]>(
				`[...document.querySelectorAll('${fresh} [data-tom-evidence-source]')].map((e) => e.dataset.tomEvidenceSource)`,
			),
			["measured", "human-reported", "agent-inferred"],
		);

		assert.match(await page.browser.text(`${fresh} blockquote`), /partido alto on nylon/);
		assert.equal((await calls()).length, 0);

		const update = '[data-tom-study-card="update"]';
		await page.browser.click(`${update} [data-tom-study-details-toggle]`);
		await page.browser.wait(`document.querySelector('${update} [data-tom-study-source="src-1"]') !== null`);
		assert.match(await page.browser.text(`${update} [data-tom-study-source="src-1"]`), /accessed 2026-05-30/);

		assert.deepEqual(
			await page.browser.evaluate<string[]>(
				`[...document.querySelectorAll('${update} .tom-sc-diff-line')].map((e) => e.dataset.op + ":" + e.textContent.trim())`,
			),
			["remove:- 64 BPM", "add:+ 56 BPM"],
		);

		assert.ok(
			await page.browser.evaluate<boolean>(
				`document.querySelector('${update} [data-tom-study-preview="pattern.md"]') !== null`,
			),
		);

		await page.browser.click(`${fresh} [data-tom-study-accept]`);
		await page.browser.wait(`document.querySelector('${fresh}').dataset.tomStudyState === "accepted"`);

		assert.ok(
			await page.browser.evaluate<boolean>(`document.querySelector('${fresh} [data-tom-study-accept]') === null`),
		);

		assert.deepEqual(
			(await calls()).find((call) => call.method === "accept"),
			{
				method: "accept",
				input: { id: "fresh", expectedRevision: "r1" },
			},
		);
	});

	it("edits the revision's files with its blocks and then shows it superseded by the accepted edit", async () => {
		const update = '[data-tom-study-card="update"]';
		await page.browser.click(`${update} [data-tom-study-edit]`);
		await page.browser.wait(`document.querySelector('${update} [data-tom-study-edit-file="pattern.md"]') !== null`);
		await page.browser.type(`${update} [data-tom-study-edit-file="pattern.md"]`, " EDITED");
		await page.browser.click(`${update} [data-tom-study-edit-save]`);
		await page.browser.wait(`document.querySelector('${update}').dataset.tomStudyState === "superseded"`);

		assert.ok(
			await page.browser.evaluate<boolean>(
				`document.querySelector('${update} [data-tom-study-accepted-newer]') !== null`,
			),
		);

		assert.ok(
			await page.browser.evaluate<boolean>(`document.querySelector('${update} [data-tom-study-edit]') === null`),
		);

		const edit = (await calls()).find((call) => call.method === "edit");

		const input = edit?.input as {
			id: string;
			expectedRevision: string;
			files: { name: string; content: string }[];
			blocks: unknown;
		};

		assert.equal(input.id, "update");
		assert.equal(input.expectedRevision, "r2");
		assert.equal(input.files.length, 1);
		assert.equal(input.files[0]?.name, "pattern.md");
		assert.match(input.files.map((file) => file.content).join(), /EDITED/);
		assert.deepEqual(input.blocks, [{ type: "rhythm-grid", file: "pattern.md" }]);
	});

	it("disables buttons while a call runs and shows a refusal inline", async () => {
		const conflict = '[data-tom-study-card="conflict"]';
		await page.browser.click(`${conflict} [data-tom-study-accept]`);
		await page.browser.wait(`document.querySelector('${conflict} [data-tom-study-drop]').disabled === true`);
		await page.browser.wait(`document.querySelector('${conflict} [data-tom-study-error]') !== null`);
		assert.match(await page.browser.text(`${conflict} [role="alert"]`), /Conflict/);

		assert.equal(
			await page.browser.evaluate<string>(`document.querySelector('${conflict}').dataset.tomStudyState`),
			"proposed",
		);

		assert.equal(
			await page.browser.evaluate<boolean>(`document.querySelector('${conflict} [data-tom-study-accept]').disabled`),
			false,
		);
	});

	it("decides a learner update, opens practice, and draws the dark theme", async () => {
		await page.browser.click('[data-tom-learner-accept="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-learner-card="lu-1"]').dataset.tomLearnerState === "accepted"`,
		);

		assert.ok(await page.browser.evaluate<boolean>(`document.querySelector('[data-tom-learner-accept]') === null`));

		await page.browser.click('[data-tom-practice-open="true"]');

		await page.browser.wait(
			`document.querySelector("[data-test-calls]").getAttribute("data-test-calls").includes("~rhythm")`,
		);

		const recorded = await calls();

		assert.deepEqual(recorded.find((call) => call.method === "decideLearnerUpdate")?.input, {
			id: "lu-1",
			action: "accept",
		});

		assert.deepEqual(recorded.find((call) => call.method === "open")?.input, ["~rhythm", "fresh"]);

		await page.browser.click('[data-test-theme="dark"]');
		await page.browser.wait(`document.querySelector('[data-tom-study-card="fresh"]').dataset.tomTheme === "dark"`);

		const background = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('[data-tom-study-card="fresh"]')).backgroundColor`,
		);

		assert.equal(background, "rgb(29, 26, 23)");
		assert.deepEqual(page.browser.errors, []);
	});
});

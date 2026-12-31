import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const HARNESS = `import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, MenuBookIcon } from "@earendil-works/pi-roam/v1/web";
import { type JSX, useMemo, useState } from "react";
import { tomPlugin } from "./plugin.ts";
import { createTomTranslator } from "./src/web/i18n.ts";
import { ProposalList } from "./src/web/session/ProposalList.tsx";
import { LearnerUpdateCard, TopicContinuationCard } from "./src/web/session/StudyCards.tsx";
import "./src/web/theme/tokens.css";

const TestApp = tomPlugin.app("proposal-test");
const testMessages = tomPlugin.messages({ en: { app: "Tom Proposal List Test" } });
const STAMP = "2026-06-01T10:00:00.000Z";
const SHA = "a".repeat(64);
const i18n = { locale: "en", noteConvention: "letter", chordConvention: "international", bilingualMode: { enabled: false } };

function item(id, title) {
	return {
		schemaVersion: 1,
		id,
		kind: "rhythm",
		title,
		purpose: "study",
		status: "proposed",
		instrumentIds: ["nylon"],
		skillIds: [],
		creator: { kind: "agent", ref: "tom" },
		origin: { request: "I want partido alto on nylon guitar" },
		revisions: [{ id: "r1", createdAt: STAMP, creator: { kind: "agent", ref: "tom" }, state: "proposed", files: [{ name: "pattern.md", sha256: SHA }], blocks: [{ type: "text", file: "pattern.md" }], sourceIds: ["src-1"], evidenceRefs: [], uncertainty: "Thumb placement varies between players." }],
		pendingRevision: "r1",
		createdAt: STAMP,
		updatedAt: STAMP,
	};
}

function Harness(): JSX.Element {
	const [calls, setCalls] = useState([]);
	const log = (entry) => setCalls((prev) => [...prev, entry]);
	const snapshot = useMemo(() => ({ config: { theme: "light", i18n }, instruments: [{ id: "nylon", name: "Nylon guitar", tuning: "standard" }] }), []);
	const tr = useMemo(() => createTomTranslator(i18n), []);
	const studies = [item("groove", "Partido alto groove"), item("drill", "Anticipation drill"), item("why", "Why it feels ahead")];
	const actions = useMemo(() => ({
		accept: async (input) => log({ method: "accept", input }),
		drop: async (input) => log({ method: "drop", input }),
		edit: async (input) => log({ method: "edit", input }),
		read: async (input) => {
			log({ method: "read", input });
			return {
				files: [{ name: "pattern.md", content: "x . x x" }],
				sources: [{ id: "src-1", url: "https://example.org/partido-alto", note: "Samba guitar method", accessedAt: "2026-05-30" }],
				madeFrom: [
					{ kind: "practice", id: "log-1", source: "measured", label: "batida 76 BPM clean", found: true },
					{ kind: "probe", id: "probe-1", source: "human-reported", label: "syncopation 3/5", found: true },
					{ kind: "goal", id: "goal-1", source: "agent-inferred", label: "Play in a roda", found: false },
				],
				writesTo: ["studies/" + input.id + "/item.json", "studies/" + input.id + "/rev-1/pattern.md"],
				changedFiles: ["pattern.md"],
				diffFromAccepted: [],
			};
		},
	}), []);
	const decideStudies = async (input) => {
		log({ method: "decideStudies", input });
		return { results: input.items.map((entry) => entry.id === "why" ? { id: entry.id, ok: false, message: "Conflict: revision changed" } : { id: entry.id, ok: true }) };
	};

	return (
		<div className="tom-root tom-session-surface" data-tom-theme="light" style={{ padding: "16px", width: "320px" }}>
			<span data-test-calls={JSON.stringify(calls)} />
			<TopicContinuationCard data={{ topicId: "partido", title: "Partido alto", sessionId: "s-1" }} onOpen={(topicId) => log({ method: "openTopic", input: topicId })} />
			<LearnerUpdateCard
				update={{ schemaVersion: 1, id: "lu-i", change: { target: "instrument", instrument: { id: "nylon-2", name: "Nylon guitar", family: "guitar", tuning: "DADGAD" } }, expectedRevision: 0, reason: "You mentioned a nylon guitar", evidenceRefs: [], agentRef: "tom", state: "proposed", createdAt: STAMP }}
				decide={async (input) => log({ method: "decideLearnerUpdate", input })}
			/>
			<ProposalList studies={studies} snapshot={snapshot} actions={actions} decideStudies={decideStudies} tr={tr} />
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

describe("proposal list in Chromium", { skip: BROWSER_SKIP }, () => {
	let harnessDir = "";
	let page: OpenedPage;

	const calls = async (): Promise<Call[]> =>
		JSON.parse(
			await page.browser.evaluate<string>(
				`document.querySelector("[data-test-calls]")?.getAttribute("data-test-calls") ?? "[]"`,
			),
		) as Call[];

	before(async () => {
		harnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-proposal-list-")));
		await cp(join(TOM_ROOT, "src"), join(harnessDir, "src"), { recursive: true });
		await cp(join(TOM_ROOT, "contract.ts"), join(harnessDir, "contract.ts"));
		await cp(join(TOM_ROOT, "messages.ts"), join(harnessDir, "messages.ts"));

		await writeFile(
			join(harnessDir, "plugin.ts"),
			`import { plugin } from "@earendil-works/pi-roam/v1";\nexport const tomPlugin = plugin("pedroklein.tom-proposal-list-test");\n`,
		);

		await writeFile(
			join(harnessDir, "package.json"),
			JSON.stringify({ name: "tom-proposal-list-test", version: "0.1.0", private: true, type: "module" }),
		);

		await writeFile(join(harnessDir, "README.md"), "# Tom proposal list test\n");

		await writeFile(
			join(harnessDir, "plugin.json"),
			JSON.stringify({
				name: "pedroklein.tom-proposal-list-test",
				title: "Tom Proposal List Test",
				description: "Browser harness for Tom's proposal list.",
				version: "0.1.0",
			}),
		);

		await writeFile(join(harnessDir, "web.tsx"), HARNESS);
		page = await openPage({ plugins: [harnessDir], as: owner, viewport: DESKTOP }, context);
		await page.open("/?app=pedroklein.tom-proposal-list-test.proposal-test");
		await page.browser.wait(`document.querySelector('[data-tom-proposal-list]') !== null`);
	});

	after(async () => {
		await page.close(context);

		if (harnessDir.length > 0) {
			await rm(harnessDir, { recursive: true, force: true });
		}
	});

	it("accepts only the selected proposals, names them, and shows a failed item inline", async () => {
		await page.browser.click('[data-tom-proposal-check="drill"]');
		await page.browser.click('[data-tom-proposal-check="why"]');

		assert.equal(
			await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-proposal-accept-selected]').getAttribute('aria-label')`,
			),
			"Accept 2 selected: Anticipation drill, Why it feels ahead",
		);

		await page.browser.click("[data-tom-proposal-accept-selected]");
		await page.browser.wait(`document.querySelector('[data-tom-proposal-error="why"]') !== null`);

		assert.deepEqual((await calls()).find((call) => call.method === "decideStudies")?.input, {
			action: "accept",
			items: [
				{ id: "drill", expectedRevision: "r1" },
				{ id: "why", expectedRevision: "r1" },
			],
		});

		assert.match(await page.browser.text('[data-tom-proposal-error="why"]'), /Conflict/);
	});

	it("loads the selected proposal's provenance, sources and file targets", async () => {
		await page.browser.click('[data-tom-proposal-open="groove"]');
		await page.browser.wait(`document.querySelector('[data-tom-proposal-source="src-1"]') !== null`);

		assert.deepEqual(
			await page.browser.evaluate<string[]>(
				`[...document.querySelectorAll('[data-tom-selected-proposal="groove"] [data-tom-evidence-source]')].map((e) => e.dataset.tomEvidenceSource)`,
			),
			["measured", "human-reported", "agent-inferred"],
		);

		assert.match(await page.browser.text('[data-tom-selected-proposal="groove"]'), /Nylon guitar · standard/);
		assert.match(await page.browser.text('[data-tom-proposal-source="src-1"]'), /accessed 2026-05-30/);
		assert.match(await page.browser.text("[data-tom-writes-to]"), /studies\/groove\/item\.json/);
		assert.match(await page.browser.text("[data-tom-proposal-uncertainty]"), /Thumb placement/);
	});

	it("opens the topic a home request continued in and shows a proposed instrument", async () => {
		assert.match(
			await page.browser.text('[data-tom-topic-continuation="partido"]'),
			/Continued in topic Partido alto/,
		);

		await page.browser.click("[data-tom-topic-continuation-open]");

		await page.browser.wait(
			`document.querySelector("[data-test-calls]").getAttribute("data-test-calls").includes("openTopic")`,
		);

		assert.deepEqual((await calls()).find((call) => call.method === "openTopic")?.input, "partido");

		const instrument = await page.browser.text('[data-tom-learner-card="lu-i"]');
		assert.match(instrument, /Instrument proposal/);
		assert.match(instrument, /Nylon guitar/);
		assert.match(instrument, /Guitar/);
		assert.match(instrument, /DADGAD/);
		assert.deepEqual(page.browser.errors, []);
	});
});

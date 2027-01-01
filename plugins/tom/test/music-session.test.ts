// Unit tests and real Chromium openPage tests for Phase 4 Custom Music-First Session chrome:
// MusicTransportHeader (SessionParts), CoverPipelineToolCard (ToolCards),
// MusicEntryCards (ChordProgressionCard with real alphaTab SVG + Web Audio, LearnHarnessCheckCard, MixDiagnosticCard),
// and MusicComposerParts (Record riff / hum as a removable take chip); Bossa Studio inside tom.app, Pi Roam's theme outside.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	Place,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	targetPath,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { MusicSessionKind } from "../contract.ts";
import { HumanAuthorshipError, type MixReport } from "../src/domain/index.ts";
import { renderScoreSvg } from "../src/notation/index.ts";
import {
	assertMusicSessionGuardrail,
	buildDefaultAlphaTexForChords,
	CHORD_CARD_TOOL_NAME,
	COVER_PIPELINE_TOOL_NAME,
	type CoverPipelinePayload,
	formatCoverPipelineStep,
	formatSessionTimer,
	gradeLearnHarnessCheck,
	LEARNHARNESS_CHECK_TOOL_NAME,
	type LearnHarnessCheckCardData,
	MIX_DIAGNOSTIC_TOOL_NAME,
	parseCoverPipelinePayload,
	summarizeCoverPipeline,
	toMixDiagnosticCardData,
} from "../src/session/index.ts";
import { musicSessionTools } from "../src/session/tools.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const MENTIONS_PLUGIN = fileURLToPath(
	new URL("../../../node_modules/@earendil-works/pi-roam/plugins/mentions/", import.meta.url),
);

function sampleCoverPipeline(): CoverPipelinePayload {
	return {
		jobId: "job-chega-01",
		songTitle: "Chega de Saudade",
		artist: "João Gilberto (Cover)",
		sourceUrl: "https://youtu.be/chega-de-saudade-cover",
		bpm: 118,
		key: "Dm → D",
		status: "done",
		steps: [
			{ id: "yt_dlp", label: "yt-dlp", detail: "1080p", status: "done" },
			{ id: "allin1", label: "allin1", detail: "5 sections · 118 BPM", status: "done" },
			{ id: "stems", label: "BS-RoFormer-SW", detail: "6 stems", status: "done" },
			{ id: "ffmpeg", label: "ffmpeg", detail: "section clips & fretboard crops", status: "done" },
			{ id: "transcription", label: "Gateway Audio+Video", detail: "bars 1–32 watched", status: "done" },
			{ id: "self_check", label: "Synthesis self-check", detail: "2 bars flagged", status: "warn" },
		],
		sectionScores: [
			{ label: "Intro", startBar: 1, endBar: 4, score: 0.96, flaggedBars: [] },
			{ label: "Part A", startBar: 5, endBar: 12, score: 0.92, flaggedBars: [] },
			{ label: "Bridge", startBar: 13, endBar: 16, score: 0.84, flaggedBars: [14, 15] },
		],
		flaggedBarsCount: 2,
		stageTarget: "guitar",
	};
}

function sampleLearnHarnessCheck(): LearnHarnessCheckCardData {
	return {
		id: "check-a7b13-voicing",
		title: "LearnHarness Check · Before we bump to 100 BPM",
		skillId: "bossa-voice-leading",
		prompt: "Why does the guitarist play A7(b13) at fret 5 instead of an open A7 here?",
		audioChords: ["Dm7", "A7", "Dm6"],
		audioLabel: "Listen to bars 13–15",
		options: [
			{
				id: "opt-voice-leading",
				label: "Keeps the F (b13) ringing on the B string while the inner voice walks C → C# → B",
				explanation: "Exact — holding the common tone F on top preserves smooth Bossa Nova voice leading.",
			},
			{
				id: "opt-wrong-g",
				label: "Open A7 does not contain the note G (b7)",
				explanation: "Open A7 does include G on the open G string; the difference is the top voice F (b13).",
			},
		],
		correctOptionId: "opt-voice-leading",
	};
}

function sampleMixReport(): MixReport {
	const now = "2026-06-01T12:00:00.000Z";

	return {
		id: "sem-perdao-v2",
		bouncePath: "~/Recordings/sem-perdao/Sem Perdão v2.wav",
		referencePath: "~/References/Wave — Tom Jobim (1967).wav",
		metrics: {
			integratedLufs: { value: -16.4, unit: "LUFS", provenance: "measured" },
			truePeakDbtp: { value: -1.1, unit: "dBTP", provenance: "measured" },
			stereoCorrelation: { value: 0.74, provenance: "derived" },
			clippingDetected: { value: false, provenance: "measured" },
			spectrumBands: [
				{
					frequencyHz: 250,
					levelDb: -25.2,
					referenceLevelDb: -29.0,
					deltaDb: 3.8,
					kind: "resonance",
					provenance: "measured",
				},
				{
					frequencyHz: 3150,
					levelDb: -34.5,
					referenceLevelDb: -31.8,
					deltaDb: -2.7,
					kind: "dip",
					provenance: "estimate",
				},
			],
		},
		createdAt: now,
		updatedAt: now,
	};
}

describe("Phase 4 unit tests: Music Session payloads, grading, provenance & guardrails", () => {
	it("formats cover-pipeline stages, summarizes section scores, and parses payloads safely", () => {
		const payload = sampleCoverPipeline();
		const firstStep = payload.steps[0];
		assert.ok(firstStep !== undefined);
		assert.equal(formatCoverPipelineStep(firstStep), "✓ yt-dlp (1080p)");

		const summary = summarizeCoverPipeline(payload);
		assert.equal(summary.completedSteps, 6);
		assert.equal(summary.totalSteps, 6);
		assert.equal(summary.flaggedBarsCount, 2);
		assert.equal(summary.averageScore, 0.91);
		assert.equal(summary.statusLabel, "Cover Pipeline Complete");

		const parsedFromString = parseCoverPipelinePayload(JSON.stringify(payload));
		assert.ok(parsedFromString !== null);
		assert.equal(parsedFromString.jobId, "job-chega-01");
		assert.equal(parsedFromString.steps.length, 6);
		assert.equal(parseCoverPipelinePayload("not-json"), null);
		assert.equal(parseCoverPipelinePayload({ hello: "world" }), null);
	});

	it("grades LearnHarness check answers and gates Mark Held on correct answers", () => {
		const check = sampleLearnHarnessCheck();

		const wrong = gradeLearnHarnessCheck(check, "opt-wrong-g");
		assert.equal(wrong.correct, false);
		assert.equal(wrong.canMarkHeld, false);
		assert.ok(wrong.feedback.includes("Open A7"));

		const right = gradeLearnHarnessCheck(check, "opt-voice-leading");
		assert.equal(right.correct, true);
		assert.equal(right.canMarkHeld, true);
		assert.ok(right.feedback.includes("voice leading"));

		const missing = gradeLearnHarnessCheck(check, "unknown-option");
		assert.equal(missing.correct, false);
		assert.equal(missing.canMarkHeld, false);
	});

	it("projects MixReport into MixDiagnosticCardData preserving provenance and top resonance/dip callout", () => {
		const card = toMixDiagnosticCardData(sampleMixReport(), "Sem Perdão v2 — Mix Check");
		assert.equal(card.integratedLufs.value, -16.4);
		assert.equal(card.integratedLufs.provenance, "measured");
		assert.equal(card.truePeakDbtp.value, -1.1);
		assert.equal(card.truePeakDbtp.provenance, "measured");
		assert.equal(card.stereoCorrelation.value, 0.74);
		assert.equal(card.stereoCorrelation.provenance, "derived");
		assert.ok(card.topCallout !== undefined);
		assert.equal(card.topCallout.kind, "resonance");
		assert.equal(card.topCallout.frequencyHz, 250);
		assert.equal(card.topCallout.provenance, "measured");
	});

	it("formats session timers and generates valid alphaTex SVG", () => {
		assert.equal(formatSessionTimer(0), "0m 00s");
		assert.equal(formatSessionTimer(1085), "18m 05s");
		assert.equal(formatSessionTimer(3840), "1h 04m");

		const alphaTex = buildDefaultAlphaTexForChords([{ symbol: "Cmaj7" }, { symbol: "Dm7" }, { symbol: "G7" }], 96);

		const rendered = renderScoreSvg(alphaTex, "alphatex", { mode: "standard", width: 540, scale: 0.75 });
		assert.ok(rendered.chunks.length > 0);
		assert.ok(rendered.chunks.some((chunk) => chunk.svg.includes("<svg")));
	});

	it("enforces human-only composition authorship guardrail while permitting own-take transcription", () => {
		assert.doesNotThrow(() => {
			assertMusicSessionGuardrail("Transcribe my recorded take into chords");
		});

		assert.doesNotThrow(() => {
			assertMusicSessionGuardrail("Explain this turnaround in Dm");
		});

		assert.throws(
			() => {
				assertMusicSessionGuardrail("Write lyrics for my chorus");
			},
			(err: unknown) => err instanceof HumanAuthorshipError,
		);

		assert.throws(
			() => {
				assertMusicSessionGuardrail("Suggest a melody for the bridge");
			},
			(err: unknown) => err instanceof HumanAuthorshipError,
		);

		assert.throws(
			() => {
				assertMusicSessionGuardrail("Generate a harmony for my song");
			},
			(err: unknown) => err instanceof HumanAuthorshipError,
		);
	});

	it("registers all 4 structured music session worker tools", () => {
		const names = musicSessionTools.map((tool) => tool.name);

		assert.deepEqual(names, [
			COVER_PIPELINE_TOOL_NAME,
			CHORD_CARD_TOOL_NAME,
			LEARNHARNESS_CHECK_TOOL_NAME,
			MIX_DIAGNOSTIC_TOOL_NAME,
		]);
	});
});

describe("MusicSessionKind worker gating (thingHarness)", () => {
	it("offers tom_* worker tools only when MusicSessionKind is held in the session or above it", async () => {
		const server = await testServer({ plugins: [TOM_ROOT, TEST_MODEL_PROVIDER], bases: "installed" }, context);

		try {
			const me = await owner(server, context);

			const h = await testHarness(
				server,
				{ plugins: [TOM_ROOT, MENTIONS_PLUGIN], settings: "agent thing" },
				context,
			);

			try {
				const chordCall = fauxToolCall(CHORD_CARD_TOOL_NAME, {
					id: "card-gate-test",
					title: "Wave Intro",
					chords: [{ symbol: "Dmaj7" }, { symbol: "Bbdim7" }],
				});

				// 1. Without MusicSessionKind: tom_* tool is not offered, so calling it fails.
				h.respond([
					fauxAssistantMessage([chordCall], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("No music tools here.")]),
				]);

				await h.ask("Show chords in a normal session.", context);
				const withoutThing = h.results();
				assert.equal(withoutThing.length, 1);
				assert.equal(withoutThing[0]?.isError, true);

				// 2. Add MusicSessionKind to the session: tom_* tools become available and execute cleanly.
				const by = { kind: "person", person: me.person } as const;

				const thingId = await server.host.root(async (ctx) => {
					const things = await ctx.get(Things, {});

					return (
						await makeThing(
							things,
							MusicSessionKind,
							{
								workspace: h.workspace,
								name: "Wave Practice",
								input: { songTitle: "Wave", songKey: "D", bpm: 116, stageTarget: "guitar" },
								by,
							},
							ctx,
						)
					).thing;
				}, context);

				await h.held(thingId, () => true, context);

				// Verify persisted MusicSessionKind context state and update method.
				await server.host.root(async (ctx) => {
					const ref = await ctx.get(MusicSessionKind.contract, { workspace: h.workspace, thing: thingId });

					try {
						const editable = withTicks(ref, "edit");
						assert.ok(editable !== undefined);
						assert.equal(editable.context.value.songTitle, "Wave");
						assert.equal(editable.context.value.bpm, 116);
						await editable.update({ bpm: 120, songKey: "F" }, ctx);
						assert.equal(editable.context.value.bpm, 120);
						assert.equal(editable.context.value.songKey, "F");
						assert.equal(editable.context.value.songTitle, "Wave");
					} finally {
						ref.release();
					}
				}, context);

				h.respond([
					fauxAssistantMessage([chordCall], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("Chord card shown.")]),
				]);

				await h.ask("Show chords in a music session.", context);
				const withThing = h.results();
				assert.equal(withThing.length, 2);
				const latest = withThing.at(-1);
				assert.ok(latest !== undefined);
				assert.equal(latest.isError, false);
				assert.ok(latest.text.includes("Wave Intro"));
				assert.deepEqual(h.errors, []);
			} finally {
				await h.close(context);
			}

			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);
		}
	});
});

describe("Real Pi Roam session chrome gating (openPage)", { skip: BROWSER_SKIP }, () => {
	let page: OpenedPage;
	let headerHarnessDir = "";
	let normalSessionId: SessionId;
	let directMusicSessionId: SessionId;
	let inheritedMusicSessionId: SessionId;
	let normalSessionPath = "";
	let directMusicSessionPath = "";
	let inheritedMusicSessionPath = "";

	before(async () => {
		headerHarnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-header-gate-harness-")));

		await writeFile(
			join(headerHarnessDir, "package.json"),
			JSON.stringify({ name: "tom-header-gate-harness", version: "0.1.0", private: true, type: "module" }, null, 2),
			"utf8",
		);

		await writeFile(join(headerHarnessDir, "README.md"), "# Header Gate Harness\n", "utf8");

		await writeFile(
			join(headerHarnessDir, "plugin.json"),
			JSON.stringify(
				{
					name: "pedroklein.tom-header-gate-test",
					title: "Tom Header Gate Test",
					description: "Mounts registered SessionParts header items for real sessions.",
					version: "0.1.0",
				},
				null,
				2,
			),
			"utf8",
		);

		await writeFile(
			join(headerHarnessDir, "web.tsx"),
			`import { defineFacet, plugin, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { appView, MenuBookIcon, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import type { JSX } from "react";

const testPlugin = plugin("pedroklein.tom-header-gate-test");
const HeaderProbeApp = testPlugin.app("header-probe");
const testMessages = testPlugin.messages({ en: { app: "Header Probe" } });

function HeaderProbeView(): JSX.Element {
	const parts = useRegistry(SessionParts);
	const params = new URLSearchParams(window.location.search);
	const session = params.get("session") as SessionId | null;
	const headerParts = (parts ?? []).filter((part) => part.slot === "header");

	return (
		<div data-header-probe-ready="true" style={{ padding: "16px" }}>
			{session === null
				? null
				: headerParts.map(({ part, component: Item }) => (
						<div key={part} data-probed-header-part={part}>
							<Item session={session} conversation={"main" as ConversationKey} />
						</div>
					))}
		</div>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: HeaderProbeApp,
		title: testMessages.message("app"),
		icon: MenuBookIcon,
		component: HeaderProbeView,
	});

	self.contribute(Translations, testMessages.translations);
});
`,
			"utf8",
		);

		page = await openPage(
			{
				plugins: [TOM_ROOT, TEST_PLACES, headerHarnessDir],
				as: owner,
				viewport: DESKTOP,
			},
			context,
		);

		const by = { kind: "person", person: page.as.person } as const;

		await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);

			const codingPlace = (
				await makeWorkspace(things, Place, { workspace: pi, name: "Coding Place", input: {}, by }, ctx)
			).workspace;

			const normalSession: WorkspaceId = (
				await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: codingPlace, name: "Normal Coding Session", input: { shared: true }, by },
					ctx,
				)
			).workspace;

			normalSessionId = normalSession as string as SessionId;

			normalSessionPath = targetPath([pi, codingPlace, normalSession], {
				kind: "workspace",
				workspace: normalSession,
			});

			const directMusicSession: WorkspaceId = (
				await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: codingPlace, name: "Direct Music Session", input: { shared: true }, by },
					ctx,
				)
			).workspace;

			directMusicSessionId = directMusicSession as string as SessionId;

			directMusicSessionPath = targetPath([pi, codingPlace, directMusicSession], {
				kind: "workspace",
				workspace: directMusicSession,
			});

			await makeThing(
				things,
				MusicSessionKind,
				{
					workspace: directMusicSession,
					name: "Wave Practice",
					input: { songTitle: "Wave", songKey: "D", bpm: 116, stageTarget: "guitar" },
					by,
				},
				ctx,
			);

			const musicPlace = (
				await makeWorkspace(things, Place, { workspace: pi, name: "Music Studio Place", input: {}, by }, ctx)
			).workspace;

			await makeThing(
				things,
				MusicSessionKind,
				{
					workspace: musicPlace,
					name: "Music Place Marker",
					input: { songTitle: "Garota de Ipanema", songKey: "F", bpm: 124, stageTarget: "piano" },
					by,
				},
				ctx,
			);

			const inheritedMusicSession: WorkspaceId = (
				await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: musicPlace, name: "Child Music Session", input: { shared: true }, by },
					ctx,
				)
			).workspace;

			inheritedMusicSessionId = inheritedMusicSession as string as SessionId;

			inheritedMusicSessionPath = targetPath([pi, musicPlace, inheritedMusicSession], {
				kind: "workspace",
				workspace: inheritedMusicSession,
			});
		}, context);
	});

	after(async () => {
		await page.close(context);

		if (headerHarnessDir.length > 0) {
			await rm(headerHarnessDir, { recursive: true, force: true });
		}
	});

	it("renders zero Tom session chrome in a normal session without MusicSessionKind", async () => {
		await page.open(normalSessionPath);
		await page.browser.wait(`document.querySelector('[contenteditable="true"]') !== null`);

		const composerCounts = await page.browser.evaluate<{ header: number; record: number }>(
			`({
				header: document.querySelectorAll('[data-tom-session-header="true"]').length,
				record: document.querySelectorAll('[data-tom-record-riff="true"]').length,
			})`,
		);

		assert.deepEqual(composerCounts, { header: 0, record: 0 });

		// Also check SessionMusicTransportHeader directly via registered SessionParts header slot.
		await page.open(`/?app=pedroklein.tom-header-gate-test.header-probe&session=${normalSessionId}`);
		await page.browser.wait(`document.querySelector('[data-header-probe-ready="true"]') !== null`);

		const headerCount = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-tom-session-header="true"]').length`,
		);

		assert.equal(headerCount, 0);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("renders Tom transport header and record riff button when MusicSessionKind is on the session", async () => {
		await page.open(directMusicSessionPath);
		await page.browser.wait(`document.querySelector('[data-tom-record-riff="true"]') !== null`);

		await page.open(`/?app=pedroklein.tom-header-gate-test.header-probe&session=${directMusicSessionId}`);
		await page.browser.wait(`document.querySelector('[data-tom-session-header="true"]') !== null`);

		const headerSong = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-header-song="true"]')?.textContent ?? ""`,
		);

		const headerBpm = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-metro-bpm="true"]')?.textContent ?? ""`,
		);

		assert.equal(headerSong, "Wave");
		assert.equal(headerBpm, "116 BPM");
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("puts a recorded take in the composer as a chip Backspace removes, with no fixed prompt chips", async () => {
		await page.open(directMusicSessionPath);
		await page.browser.wait(`document.querySelector('[data-tom-record-riff="true"]') !== null`);

		assert.equal(await page.browser.evaluate<boolean>(`document.body.textContent.includes("Slow to 75%")`), false);

		const takeChips = `Array.from(document.querySelectorAll('[data-composer-field] [data-chip-kind="mention"]')).filter((chip) => chip.textContent.includes("Take 1")).length`;

		await page.browser.click('[data-tom-record-riff="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-record-riff="true"]')?.getAttribute("data-recording") === "true"`,
		);

		await page.browser.click('[data-tom-record-riff="true"]');
		await page.browser.wait(`${takeChips} === 1`);

		assert.equal(await page.browser.evaluate<number>(`document.querySelectorAll("[data-tom-last-take]").length`), 0);

		for (let press = 0; press < 3 && (await page.browser.evaluate<number>(takeChips)) > 0; press += 1) {
			await page.browser.call("Input.dispatchKeyEvent", {
				type: "keyDown",
				key: "Backspace",
				code: "Backspace",
				windowsVirtualKeyCode: 8,
			});

			await page.browser.call("Input.dispatchKeyEvent", {
				type: "keyUp",
				key: "Backspace",
				code: "Backspace",
				windowsVirtualKeyCode: 8,
			});
		}

		await page.browser.wait(`${takeChips} === 0`);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("draws the composer part with Pi Roam's light and dark theme outside tom.app", async () => {
		await page.open(directMusicSessionPath);
		await page.browser.wait(`document.querySelector('[data-tom-record-riff="true"]') !== null`);

		const colors = `(() => {
			const resolve = (parent, tokens) => {
				const probe = document.createElement("span");
				probe.style.color = tokens[0];
				probe.style.borderColor = tokens[1];
				parent.append(probe);
				const style = getComputedStyle(probe);
				const found = { surface: style.color, ink: style.borderTopColor };
				probe.remove();
				return found;
			};
			const part = document.querySelector('[data-tom-record-riff="true"]').parentElement;
			return {
				tom: resolve(part, ["var(--tom-surface)", "var(--tom-ink)"]),
				roam: resolve(document.body, ["var(--semantic-color-background-surface)", "var(--semantic-color-text-primary)"]),
			};
		})()`;

		const read = async (scheme: "light" | "dark") => {
			await page.browser.evaluate(`document.documentElement.setAttribute("data-color-scheme", "${scheme}")`);

			return page.browser.evaluate<{
				tom: { surface: string; ink: string };
				roam: { surface: string; ink: string };
			}>(colors);
		};

		const light = await read("light");
		const dark = await read("dark");

		assert.deepEqual(light.tom, light.roam);
		assert.deepEqual(dark.tom, dark.roam);
		assert.notEqual(light.tom.surface, dark.tom.surface);
		assert.deepEqual(page.browser.errors, []);
	});

	it("inherits MusicSessionKind from a parent Music workspace in child sessions", async () => {
		await page.open(inheritedMusicSessionPath);
		await page.browser.wait(`document.querySelector('[data-tom-record-riff="true"]') !== null`);

		await page.open(`/?app=pedroklein.tom-header-gate-test.header-probe&session=${inheritedMusicSessionId}`);
		await page.browser.wait(`document.querySelector('[data-tom-session-header="true"]') !== null`);

		const headerSong = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-header-song="true"]')?.textContent ?? ""`,
		);

		const headerBpm = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-metro-bpm="true"]')?.textContent ?? ""`,
		);

		assert.equal(headerSong, "Garota de Ipanema");
		assert.equal(headerBpm, "124 BPM");
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

describe(
	"Phase 4 Chromium openPage tests: Custom Music Session surfaces in light & dark Bossa Studio themes",
	{ skip: BROWSER_SKIP },
	() => {
		let harnessDir = "";
		let page: OpenedPage;

		before(async () => {
			harnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-music-session-browser-")));

			await cp(join(TOM_ROOT, "src"), join(harnessDir, "src"), { recursive: true });
			await cp(join(TOM_ROOT, "contract.ts"), join(harnessDir, "contract.ts"));
			await cp(join(TOM_ROOT, "messages.ts"), join(harnessDir, "messages.ts"));
			await mkdir(join(harnessDir, "node_modules/@coderline"), { recursive: true });

			await cp(
				join(TOM_ROOT, "node_modules/@coderline/alphatab"),
				join(harnessDir, "node_modules/@coderline/alphatab"),
				{ recursive: true },
			);

			await writeFile(
				join(harnessDir, "plugin.ts"),
				`import { plugin } from "@earendil-works/pi-roam/v1";
export const tomPlugin = plugin("pedroklein.tom-music-session-test");
`,
				"utf8",
			);

			await writeFile(
				join(harnessDir, "package.json"),
				JSON.stringify(
					{
						name: "tom-music-session-test-harness",
						version: "0.1.0",
						private: true,
						type: "module",
						dependencies: {
							"@coderline/alphatab": "*",
						},
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(join(harnessDir, "README.md"), "# Tom Music Session Test Harness\n", "utf8");

			await writeFile(
				join(harnessDir, "plugin.json"),
				JSON.stringify(
					{
						name: "pedroklein.tom-music-session-test",
						title: "Tom Music Session Test",
						description: "Browser test harness for custom music session surfaces.",
						version: "0.1.0",
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(
				join(harnessDir, "web.tsx"),
				`import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, MenuBookIcon } from "@earendil-works/pi-roam/v1/web";
import { type JSX, useState } from "react";
import { tomPlugin } from "./plugin.ts";
import type { TomMusicI18nConfig } from "./src/config/index.ts";
import {
	type ChordProgressionCardData,
	type CoverPipelinePayload,
	type LearnHarnessCheckCardData,
	type MixDiagnosticCardData,
} from "./src/session/index.ts";
import {
	ChordProgressionCard,
	CoverPipelineCard,
	LearnHarnessCheckCard,
	MixDiagnosticCard,
	MusicTransportHeader,
	RecordRiffButton,
} from "./src/web/session/index.ts";
import "./src/web/theme/tokens.css";

const SessionTestApp = tomPlugin.app("session-test");
const testMessages = tomPlugin.messages({ en: { app: "Tom Music Session Test" } });

const PIPELINE: CoverPipelinePayload = {
	jobId: "job-chega-01",
	songTitle: "Chega de Saudade",
	artist: "João Gilberto (Cover)",
	bpm: 118,
	key: "Dm → D",
	status: "done",
	steps: [
		{ id: "yt_dlp", label: "yt-dlp", detail: "1080p", status: "done" },
		{ id: "allin1", label: "allin1", detail: "5 sections · 118 BPM", status: "done" },
		{ id: "stems", label: "BS-RoFormer-SW", detail: "6 stems", status: "done" },
		{ id: "ffmpeg", label: "ffmpeg", detail: "clips & crops", status: "done" },
		{ id: "transcription", label: "Gateway Audio+Video", detail: "watched", status: "done" },
		{ id: "self_check", label: "Synthesis self-check", detail: "2 bars flagged", status: "warn" },
	],
	sectionScores: [
		{ label: "Intro", startBar: 1, endBar: 4, score: 0.96, flaggedBars: [] },
		{ label: "Bridge", startBar: 13, endBar: 16, score: 0.84, flaggedBars: [14, 15] },
	],
	flaggedBarsCount: 2,
	stageTarget: "guitar",
};

const CHORD_CARD: ChordProgressionCardData = {
	id: "card-bridge-voice-leading",
	title: "Bridge Voice Leading (Bars 13–15) · Playable Card",
	subtitle: "Bossa Nova inner voice walk",
	tempoBpm: 92,
	speedPercent: 78,
	loopBars: { startBar: 13, endBar: 15 },
	chords: [
		{ symbol: "Cmaj7", fingering: "x 3 5 4 5 3", note: "Tonic color", active: false },
		{ symbol: "Dm7", fingering: "x 5 7 5 6 5", note: "Root on A string fret 5", active: true },
		{ symbol: "Bm7b5", fingering: "x 2 3 2 3 x", note: "Half-diminished turnaround", active: false },
	],
};

const CHECK_CARD: LearnHarnessCheckCardData = {
	id: "check-a7b13",
	title: "LearnHarness Check · Before we bump to 100 BPM",
	skillId: "bossa-voice-leading",
	prompt: "Why does the guitarist play A7(b13) at fret 5 instead of an open A7 here?",
	audioChords: ["Dm7", "A7", "Dm6"],
	audioLabel: "Listen to bars 13–15",
	options: [
		{
			id: "opt-correct",
			label: "Keeps the F (b13) ringing on the B string while the inner voice walks C → C# → B",
			explanation: "Correct — the ringing F keeps smooth top-voice continuity.",
		},
		{
			id: "opt-wrong",
			label: "Open A7 does not contain the note G (b7)",
			explanation: "Open A7 does contain G on the open G string.",
		},
	],
	correctOptionId: "opt-correct",
};

const MIX_CARD: MixDiagnosticCardData = {
	id: "mix-sem-perdao-v2",
	title: "Sem Perdão v2 — Measured Mix Diagnostic",
	bouncePath: "~/Recordings/sem-perdao/Sem Perdão v2.wav",
	referencePath: "~/References/Wave — Tom Jobim (1967).wav",
	integratedLufs: { value: -16.4, unit: "LUFS", provenance: "measured" },
	truePeakDbtp: { value: -1.1, unit: "dBTP", provenance: "measured" },
	stereoCorrelation: { value: 0.74, provenance: "derived" },
	topCallout: {
		kind: "resonance",
		frequencyHz: 250,
		title: "250 Hz resonance (+3.8 dB)",
		detail: "Low-mid buildup on nylon guitar body relative to reference.",
		deltaDb: 3.8,
		severity: "warn",
		provenance: "estimate",
	},
};

function MusicSessionHarness(): JSX.Element {
	const [theme, setTheme] = useState<"light" | "dark">("light");
	const [chordStyle, setChordStyle] = useState<"international" | "brazilian">("brazilian");
	const [stageOpens, setStageOpens] = useState<string[]>([]);
	const [composerText, setComposerText] = useState<string>("");

	const i18n: TomMusicI18nConfig = {
		locale: "en",
		noteConvention: "letter",
		chordConvention: chordStyle,
		bilingualMode: { enabled: false },
	};

	return (
		<div
			className="tom-root"
			data-tom-theme={theme}
			data-tom-session-harness="true"
			style={{ padding: "16px", overflow: "auto", display: "flex", flexDirection: "column", gap: "14px" }}
		>
			<div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
				<button type="button" data-test-theme="light" onClick={() => setTheme("light")}>
					Light
				</button>
				<button type="button" data-test-theme="dark" onClick={() => setTheme("dark")}>
					Dark
				</button>
				<button
					type="button"
					data-test-chords="international"
					onClick={() => setChordStyle("international")}
				>
					International
				</button>
				<button type="button" data-test-chords="brazilian" onClick={() => setChordStyle("brazilian")}>
					Brazilian
				</button>
				<span data-test-stage-opens={String(stageOpens.length)}>{stageOpens.join(",")}</span>
			</div>

			<MusicTransportHeader
				songTitle="Learn Chega de Saudade"
				songKey="Dm → D"
				initialBpm={92}
				tunerNote="E2"
				tunerCents={0}
				initialElapsedSec={1080}
				stageTarget="guitar"
				i18n={i18n}
				onOpenStage={(target) => setStageOpens((prev) => [...prev, target])}
			/>

			<CoverPipelineCard
				payload={PIPELINE}
				onOpenStage={(target) => setStageOpens((prev) => [...prev, \`pipeline:\${target}\`])}
			/>

			<ChordProgressionCard data={CHORD_CARD} i18n={i18n} />

			<LearnHarnessCheckCard data={CHECK_CARD} />

			<MixDiagnosticCard data={MIX_CARD} />

			<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
				<div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
					<RecordRiffButton onTake={(take) => setComposerText(\`\${take.take} \${String(take.microphone)}\`)} />
					<input
						type="text"
						data-test-composer-input="true"
						value={composerText}
						onChange={(e) => setComposerText(e.target.value)}
						style={{ flex: 1, height: "34px", padding: "0 10px" }}
					/>
				</div>
			</div>
		</div>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: SessionTestApp,
		title: testMessages.message("app"),
		icon: MenuBookIcon,
		component: MusicSessionHarness,
	});

	self.contribute(Translations, testMessages.translations);
});
`,
				"utf8",
			);

			page = await openPage(
				{
					plugins: [harnessDir],
					as: owner,
					viewport: DESKTOP,
				},
				context,
			);

			await page.open("/?app=pedroklein.tom-music-session-test.session-test");
		});

		after(async () => {
			await page.close(context);

			if (harnessDir.length > 0) {
				await rm(harnessDir, { recursive: true, force: true });
			}
		});

		it("renders all 4 music session surfaces interactively in light & dark Bossa Studio themes with zero errors", async () => {
			await page.browser.wait(`document.querySelector('[data-tom-session-harness="true"]') !== null`);

			// 1. Light theme Papel Pólen (#f8f4ec)
			const lightBg = await page.browser.evaluate<string>(
				`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
			);

			assert.equal(lightBg, "rgb(248, 244, 236)");

			// 2. MusicTransportHeader: song, key, interactive metronome, tuner, timer, Open Stage
			const headerSong = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-header-song="true"]')?.textContent ?? ""`,
			);

			assert.equal(headerSong, "Learn Chega de Saudade");

			await page.browser.click('[data-tom-metro-inc="true"]');

			await page.browser.wait(`document.querySelector('[data-tom-metro-bpm="true"]')?.textContent === "94 BPM"`);

			await page.browser.click('[data-tom-metro-toggle="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-metro-toggle="true"]')?.getAttribute("aria-pressed") === "true"`,
			);

			await page.browser.click('[data-tom-metro-toggle="true"]');
			await page.browser.click('[data-tom-open-stage="true"]');

			await page.browser.wait(
				`document.querySelector('[data-test-stage-opens]')?.getAttribute("data-test-stage-opens") === "1"`,
			);

			// 3. CoverPipelineToolCard: all 6 stages, section scores, flagged bars count, Open Stage
			const stepCount = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-pipeline-step]').length`,
			);

			assert.equal(stepCount, 6);

			const flaggedText = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-flagged-bars="true"]')?.textContent ?? ""`,
			);

			assert.equal(flaggedText, "2 flagged bars");

			await page.browser.click('[data-tom-pipeline-open-stage="true"]');

			await page.browser.wait(
				`document.querySelector('[data-test-stage-opens]')?.getAttribute("data-test-stage-opens") === "2"`,
			);

			// 4a. ChordProgressionCard: Brazilian chords (C7M, Bø), real alphaTab SVG staff, Play button
			const firstChordBr = await page.browser.evaluate<string>(
				`document.querySelector('[data-tom-chord-tile="0"]')?.getAttribute("data-tom-chord-symbol") ?? ""`,
			);

			assert.equal(firstChordBr, "C7M");

			await page.browser.click('[data-test-chords="international"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-chord-tile="0"]')?.getAttribute("data-tom-chord-symbol") === "Cmaj7"`,
			);

			const svgCount = await page.browser.evaluate<number>(
				`document.querySelectorAll('[data-tom-chord-staff="true"] svg').length`,
			);

			assert.ok(svgCount >= 1, "expected real alphaTab SVG mini-staff inside ChordProgressionCard");

			await page.browser.click('[data-tom-chord-play="true"]');

			await page.browser.wait(
				`Number(document.querySelector('[data-tom-chord-card]')?.getAttribute("data-tom-play-count") ?? "0") >= 1`,
			);

			// 4b. LearnHarnessCheckCard: listen, wrong answer -> disabled Mark Held, correct answer -> Mark Held
			await page.browser.click('[data-tom-check-listen="true"]');

			await page.browser.wait(
				`Number(document.querySelector('[data-tom-check-card]')?.getAttribute("data-tom-listen-count") ?? "0") >= 1`,
			);

			await page.browser.click('[data-tom-check-option="opt-wrong"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-check-feedback="true"]')?.getAttribute("data-correct") === "false"`,
			);

			const disabledAfterWrong = await page.browser.evaluate<boolean>(
				`Boolean(document.querySelector('[data-tom-mark-held="true"]')?.disabled)`,
			);

			assert.equal(disabledAfterWrong, true);

			await page.browser.click('[data-tom-check-option="opt-correct"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-check-feedback="true"]')?.getAttribute("data-correct") === "true"`,
			);

			await page.browser.click('[data-tom-mark-held="true"]');
			await page.browser.wait(`document.querySelector('[data-tom-held-badge="true"]') !== null`);

			// 4c. MixDiagnosticCard: LUFS, True Peak, Stereo Correlation, top callout + explicit provenance pills
			const provenances = await page.browser.evaluate<string[]>(
				`Array.from(document.querySelectorAll('[data-tom-mix-card] [data-provenance]')).map((el) => el.getAttribute("data-provenance") ?? "")`,
			);

			assert.ok(provenances.includes("measured"));
			assert.ok(provenances.includes("derived"));
			assert.ok(provenances.includes("estimate"));

			// 5. MusicComposerParts: Record riff / hum hands the take over
			await page.browser.click('[data-tom-record-riff="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-record-riff="true"]')?.getAttribute("data-recording") === "true"`,
			);

			await page.browser.click('[data-tom-record-riff="true"]');

			await page.browser.wait(
				`document.querySelector('[data-tom-record-riff="true"]')?.getAttribute("data-recording") === "false"`,
			);

			const recordedVal = await page.browser.evaluate<string>(
				`document.querySelector('[data-test-composer-input="true"]')?.value ?? ""`,
			);

			assert.match(recordedVal, /^take-1 (true|false)$/);

			const recordBg = `(() => {
				const probe = document.createElement("span");
				probe.style.color = "var(--tom-surface)";
				document.querySelector('[data-tom-record-riff="true"]').parentElement.append(probe);
				const color = getComputedStyle(probe).color;
				probe.remove();
				return color;
			})()`;

			assert.equal(await page.browser.evaluate<string>(recordBg), "rgb(255, 253, 248)");

			// 6. Switch to Dark theme Jacarandá Night (#141210)
			await page.browser.click('[data-test-theme="dark"]');

			await page.browser.wait(
				`getComputedStyle(document.querySelector('.tom-root')).backgroundColor === "rgb(20, 18, 16)"`,
			);

			assert.equal(await page.browser.evaluate<string>(recordBg), "rgb(29, 26, 23)");

			const cardBg = await page.browser.evaluate<string>(
				`getComputedStyle(document.querySelector('[data-tom-mix-card]')).backgroundColor`,
			);

			assert.equal(cardBg, "rgb(29, 26, 23)");

			// 7. Zero console/page/server errors
			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});
	},
);

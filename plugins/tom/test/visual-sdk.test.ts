import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { LoopController, StemMixer } from "../src/audio/index.ts";
import type { Composition } from "../src/domain/index.ts";
import type { MusicI18nPreferences } from "../src/i18n/index.ts";
import { createTomLibraryStore } from "../src/store/library-store.ts";
import {
	attachVisualSdkHostBridge,
	BOSSA_VOICE_LEADING_VISUAL,
	buildVisualSdkBootstrapScript,
	buildVisualSdkThemeCss,
	CIRCLE_OF_FIFTHS_VISUAL,
	chordSymbolToMidiNotes,
	createDirectVisualSdk,
	createIframeVisualSdkClient,
	createMockMicPitchSource,
	createMockMidiSource,
	type MessageEventLike,
	type MessageListenTarget,
	type MessagePostTarget,
	type MicPitchEvent,
	type MidiNoteEvent,
	noteToMidi,
	parseVisualSdkRequest,
	TOM_VISUAL_SDK_CHANNEL,
	type VisualPinEntityKind,
	VisualSdkProtocolError,
	VisualSynth,
	type VisualTransportState,
	validatePinVisualInput,
	wrapVisualHtmlDocument,
} from "../src/visual-sdk/index.ts";
import { createLibraryVisualPinStorage } from "../src/visual-sdk/pin-store.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const BRAZILIAN_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "unicode",
};

interface MockMessagePair {
	readonly hostPost: MessagePostTarget;
	readonly hostListen: MessageListenTarget;
	readonly clientPost: MessagePostTarget;
	readonly clientListen: MessageListenTarget;
}

function createMockMessagePair(): MockMessagePair {
	const hostListeners = new Set<(event: MessageEventLike) => void>();
	const clientListeners = new Set<(event: MessageEventLike) => void>();

	return {
		hostPost: {
			postMessage(message: unknown) {
				queueMicrotask(() => {
					for (const listener of [...clientListeners]) {
						listener({ data: message });
					}
				});
			},
		},
		hostListen: {
			addEventListener(_type, listener) {
				hostListeners.add(listener);
			},
			removeEventListener(_type, listener) {
				hostListeners.delete(listener);
			},
		},
		clientPost: {
			postMessage(message: unknown) {
				queueMicrotask(() => {
					for (const listener of [...hostListeners]) {
						listener({ data: message });
					}
				});
			},
		},
		clientListen: {
			addEventListener(_type, listener) {
				clientListeners.add(listener);
			},
			removeEventListener(_type, listener) {
				clientListeners.delete(listener);
			},
		},
	};
}

describe("Tom Visual SDK unit tests: protocol, synth, RPC bridge, hardware streams & library pinning", () => {
	it("validates SDK requests and rejects malformed channels, methods, and unsafe pin paths", () => {
		const valid = parseVisualSdkRequest({
			channel: TOM_VISUAL_SDK_CHANNEL,
			kind: "request",
			id: "req-1",
			method: "playChord",
			params: { notesOrSymbol: "G7" },
		});

		assert.equal(valid.method, "playChord");

		assert.throws(
			() =>
				parseVisualSdkRequest({
					channel: "wrong.channel",
					kind: "request",
					id: "req-2",
					method: "playChord",
				}),
			VisualSdkProtocolError,
		);

		assert.throws(
			() =>
				parseVisualSdkRequest({
					channel: TOM_VISUAL_SDK_CHANNEL,
					kind: "request",
					id: "req-3",
					method: "deleteLibrary",
				}),
			VisualSdkProtocolError,
		);

		assert.throws(
			() =>
				validatePinVisualInput({
					entityKind: "song",
					entityId: "../escape",
					visualId: "wheel",
					title: "Wheel",
					html: "<p>hi</p>",
				}),
			VisualSdkProtocolError,
		);

		assert.throws(
			() =>
				validatePinVisualInput({
					entityKind: "invalid-kind",
					entityId: "wave",
					visualId: "wheel",
					title: "Wheel",
					html: "<p>hi</p>",
				}),
			VisualSdkProtocolError,
		);
	});

	it("converts notes and chord symbols to MIDI pitches and plays safely in headless mode", async () => {
		assert.equal(noteToMidi("C4"), 60);
		assert.equal(noteToMidi("A4"), 69);
		assert.deepEqual(chordSymbolToMidiNotes("G7", 3), [55, 59, 62, 65]);
		assert.deepEqual(chordSymbolToMidiNotes("Db7", 3), [49, 53, 56, 59]);

		const synth = new VisualSynth({ audioContext: null });
		await synth.playNote("A4", { durationSec: 0.4 });
		await synth.playChord("G7", { octave: 3 });
		await synth.playChord(["D3", "C4", "F4", "A4"]);
		synth.stopAll();

		const history = synth.getHistory();
		assert.equal(history.length, 1 + 4 + 4);
		assert.equal(history[0]?.midi, 69);
		synth.dispose();
	});

	it("bridges playChord, StemMixer/LoopController transport, renderAlphaTex, i18n, and MIDI/Mic streams over postMessage", async () => {
		const synth = new VisualSynth({ audioContext: null });
		const mixer = new StemMixer({ durationSec: 120 });
		const loopController = new LoopController({ totalBars: 16, tempoBpm: 120, beatsPerBar: 4 });
		const midi = createMockMidiSource();
		const mic = createMockMicPitchSource();

		const directSdk = createDirectVisualSdk({
			synth,
			mixer,
			loopController,
			i18n: BRAZILIAN_I18N,
			midiSource: midi.source,
			micSource: mic.source,
		});

		const pair = createMockMessagePair();
		const detachHost = attachVisualSdkHostBridge(directSdk, pair.hostPost, pair.hostListen);
		const client = createIframeVisualSdkClient(pair.clientPost, pair.clientListen);

		try {
			await client.playChord("G7", { octave: 3 });
			assert.equal(synth.getHistory().length, 4);

			const rendered = await client.renderAlphaTex(
				':2 (3.6 3.4 4.3 3.2) { ch "Cmaj7" } (4.5 3.4 4.3 2.2) { ch "Bm7(b5)" }',
			);

			assert.ok(rendered.svg.includes("<svg"), "expected real alphaTab SVG");
			assert.equal(rendered.barCount, 1);
			assert.deepEqual(rendered.formattedChords, ["C7M", "Bø"]);

			assert.equal(await client.formatChord("Cmaj7"), "C7M");
			assert.equal(await client.formatNote("Bb4", { system: "solfege" }), "Si♭4");

			const transportUpdates: VisualTransportState[] = [];

			const unsubTransport = client.onTransportChange((state) => {
				transportUpdates.push(state);
			});

			const afterLoop = await client.setLoop(2, 5);
			assert.ok(afterLoop.loop !== null);
			assert.equal(afterLoop.loop.startBar, 2);
			assert.equal(afterLoop.loop.endBar, 5);

			const ctrlLoop = loopController.getLoop();
			assert.ok(ctrlLoop !== null);
			assert.equal(ctrlLoop.startBar, 2);
			assert.equal(ctrlLoop.endBar, 5);

			const afterSeek = await client.seekStem(12.5);
			assert.equal(afterSeek.currentTimeSec, 12.5);

			const afterGain = await client.setStemGain("vocals", 0.25);
			assert.equal(afterGain.stemGains.vocals, 25);

			assert.ok(transportUpdates.length > 0, "expected transport change events over postMessage");
			unsubTransport();

			// MIDI & Mic subscription lifecycle across postMessage
			const receivedMidi: MidiNoteEvent[] = [];
			const receivedMic: MicPitchEvent[] = [];

			const unsubMidi = client.subscribeMidi((ev) => {
				receivedMidi.push(ev);
			});

			const unsubMic = client.subscribeMicPitch((ev) => {
				receivedMic.push(ev);
			});

			// Wait for subscribe RPC microtasks to complete
			await client.getTransportState();
			assert.equal(midi.listenerCount(), 1);
			assert.equal(mic.listenerCount(), 1);

			midi.emit({
				type: "noteon",
				note: 64,
				noteName: "E4",
				velocity: 96,
				channel: 1,
				timestamp: 100,
			});

			mic.emit({
				hz: 440,
				noteName: "A4",
				midi: 69,
				cents: -2,
				clarity: 0.96,
				timestamp: 101,
			});

			await client.getTransportState();
			assert.equal(receivedMidi.length, 1);
			assert.equal(receivedMidi[0]?.noteName, "E4");
			assert.equal(receivedMic.length, 1);
			assert.equal(receivedMic[0]?.noteName, "A4");

			unsubMidi();
			unsubMic();
			await client.getTransportState();

			assert.equal(midi.listenerCount(), 0, "MIDI source must detach on unsubscribe");
			assert.equal(mic.listenerCount(), 0, "Mic source must detach on unsubscribe");
		} finally {
			client.dispose();
			detachHost();
			directSdk.dispose();
			mixer.dispose();
			synth.dispose();
		}
	});

	it("pins, lists, and loads standalone visuals across Song, Skill, Drill, Genre, and Composition without mutating composition art", async () => {
		const tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-visual-pins-")));

		try {
			const store = createTomLibraryStore(tempRoot);

			// Create a real human-authored composition first to prove pinning never mutates composition art
			const originalComp: Composition = {
				id: "samba-da-tarde",
				title: "Samba da Tarde",
				intention: "Human-authored nylon guitar sketch",
				instrumentIds: ["nylon-guitar"],
				key: "D",
				meter: "2/4",
				bpm: 112,
				originalVersion: {
					version: 1,
					createdAt: "2026-04-01T10:00:00.000Z",
					lyricsFile: "lyrics-v1.md",
					lyrics: "Linha original humana\n",
					notes: "v1 sketch",
					authorship: { author: "human", source: "human-written" },
				},
				versions: [],
				takes: [],
				mixBounces: [],
				studyQuestions: [],
				createdAt: "2026-04-01T10:00:00.000Z",
				updatedAt: "2026-04-01T10:00:00.000Z",
			};

			await store.saveComposition(originalComp);

			const pinStorage = createLibraryVisualPinStorage(store);
			const sdk = createDirectVisualSdk({ pinStorage });

			const targets: readonly (readonly [VisualPinEntityKind, string, string])[] = [
				["song", "garota-de-ipanema", "songs"],
				["skill", "tritone-substitution", "skills"],
				["drill", "bossa-voice-leading-drill", "drills"],
				["genre", "bossa-nova", "genres"],
				["composition", "samba-da-tarde", "compositions"],
			];

			for (const [entityKind, entityId, collectionDir] of targets) {
				const pinned = await sdk.pinVisual({
					entityKind,
					entityId,
					visualId: CIRCLE_OF_FIFTHS_VISUAL.id,
					title: CIRCLE_OF_FIFTHS_VISUAL.title,
					html: CIRCLE_OF_FIFTHS_VISUAL.html,
				});

				assert.equal(pinned.entityKind, entityKind);
				assert.equal(pinned.entityId, entityId);
				assert.equal(pinned.visualId, CIRCLE_OF_FIFTHS_VISUAL.id);

				const expectedPath = join(
					tempRoot,
					collectionDir,
					entityId,
					"visuals",
					`${CIRCLE_OF_FIFTHS_VISUAL.id}.html`,
				);

				assert.equal(pinned.filePath, expectedPath);

				const listed = await sdk.listPinnedVisuals(entityKind, entityId);
				assert.deepEqual(listed, [CIRCLE_OF_FIFTHS_VISUAL.id]);

				const loaded = await sdk.loadPinnedVisual(entityKind, entityId, CIRCLE_OF_FIFTHS_VISUAL.id);
				assert.ok(loaded !== null);
				assert.ok(loaded.includes('data-tom-visual-sdk="v1"'), "pinned HTML must include bootstrap script");

				assert.ok(
					loaded.includes('data-tom-visual-theme="bossa-studio"'),
					"pinned HTML must include Bossa Studio tokens",
				);

				assert.ok(loaded.includes("window.tomVisual"), "pinned HTML must expose window.tomVisual");

				const diskHtml = await readFile(expectedPath, "utf8");
				assert.equal(diskHtml, loaded);
			}

			// Verify composition human-authored art is completely untouched
			const reloadedComp = await store.getComposition("samba-da-tarde");
			assert.ok(reloadedComp !== undefined);
			assert.equal(reloadedComp.originalVersion.lyrics, "Linha original humana\n");
			assert.equal(reloadedComp.versions.length, 0);

			// Verify idempotent wrapping
			const wrappedOnce = wrapVisualHtmlDocument("<p>Hello</p>", { title: "Test", theme: "dark" });
			const wrappedTwice = wrapVisualHtmlDocument(wrappedOnce, { title: "Test", theme: "dark" });
			assert.equal(wrappedTwice, wrappedOnce);
			assert.ok(buildVisualSdkBootstrapScript().includes("window.tomVisual"));
			assert.ok(buildVisualSdkThemeCss("dark").includes("#141210"));

			sdk.dispose();
		} finally {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});
});

interface CdpFrameTreeNode {
	readonly frame: { readonly id: string };
	readonly childFrames?: readonly CdpFrameTreeNode[];
}

async function evaluateInVisualIframe<T>(page: OpenedPage, visualAttr: string, expression: string): Promise<T> {
	const treeResp = (await page.browser.call("Page.getFrameTree")) as { readonly frameTree: CdpFrameTreeNode };

	const frameIds: string[] = [];

	const collect = (node: CdpFrameTreeNode): void => {
		for (const child of node.childFrames ?? []) {
			frameIds.push(child.frame.id);
			collect(child);
		}
	};

	collect(treeResp.frameTree);

	for (const frameId of frameIds) {
		const world = (await page.browser.call("Page.createIsolatedWorld", {
			frameId,
			worldName: "tom-visual-sdk-test",
		})) as { readonly executionContextId: number };

		const probe = (await page.browser.call("Runtime.evaluate", {
			contextId: world.executionContextId,
			expression: `document.querySelector('[data-visual="${visualAttr}"]') !== null`,
			returnByValue: true,
		})) as { readonly result: { readonly value?: boolean } };

		if (probe.result.value === true) {
			const evalResp = (await page.browser.call("Runtime.evaluate", {
				contextId: world.executionContextId,
				expression,
				returnByValue: true,
				awaitPromise: true,
			})) as {
				readonly result: { readonly value?: T };
				readonly exceptionDetails?: { readonly text?: string };
			};

			if (evalResp.exceptionDetails !== undefined) {
				throw new Error(`Iframe evaluation error: ${evalResp.exceptionDetails.text ?? "unknown"}`);
			}

			return evalResp.result.value as T;
		}
	}

	throw new Error(`Could not find sandboxed iframe with data-visual="${visualAttr}"`);
}

describe(
	"Tom Visual SDK Chromium browser tests: TomVisualHost & both bespoke interactive visuals",
	{ skip: BROWSER_SKIP },
	() => {
		let harnessDir = "";
		let page: OpenedPage;

		before(async () => {
			harnessDir = await realpath(await mkdtemp(join(tmpdir(), "tom-visual-sdk-harness-")));
			await cp(join(TOM_ROOT, "src"), join(harnessDir, "src"), { recursive: true });
			await mkdir(join(harnessDir, "node_modules/@coderline"), { recursive: true });

			await cp(
				join(TOM_ROOT, "node_modules/@coderline/alphatab"),
				join(harnessDir, "node_modules/@coderline/alphatab"),
				{ recursive: true },
			);

			await cp(
				join(TOM_ROOT, "node_modules/signalsmith-stretch"),
				join(harnessDir, "node_modules/signalsmith-stretch"),
				{ recursive: true },
			);

			await writeFile(
				join(harnessDir, "package.json"),
				JSON.stringify(
					{
						name: "tom-visual-sdk-test",
						version: "0.1.0",
						private: true,
						type: "module",
						dependencies: {
							"@coderline/alphatab": "*",
							"signalsmith-stretch": "*",
						},
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(join(harnessDir, "README.md"), "# Tom Visual SDK Test Harness\n", "utf8");

			await writeFile(
				join(harnessDir, "plugin.json"),
				JSON.stringify(
					{
						name: "pedroklein.tom-visual-sdk-test",
						version: "0.1.0",
						title: "Tom Visual SDK Test",
						description: "Test harness for TomVisualHost and sample interactive visuals",
					},
					null,
					2,
				),
				"utf8",
			);

			await writeFile(
				join(harnessDir, "plugin.ts"),
				`import { plugin } from "@earendil-works/pi-roam/v1";
export const testPlugin = plugin("pedroklein.tom-visual-sdk-test");
`,
				"utf8",
			);

			await writeFile(
				join(harnessDir, "web.tsx"),
				`import type { JSX } from "react";
import { useCallback, useMemo, useState } from "react";
import { Translations, defineFacet } from "@earendil-works/pi-roam/v1";
import { MenuBookIcon, appView } from "@earendil-works/pi-roam/v1/web";
import { testPlugin } from "./plugin.ts";
import { LoopController, StemMixer } from "./src/audio/index.ts";
import {
	BOSSA_VOICE_LEADING_VISUAL,
	CIRCLE_OF_FIFTHS_VISUAL,
	type PinVisualInput,
	type PinnedVisualSummary,
	type VisualSdkMethod,
} from "./src/visual-sdk/index.ts";
import { TomVisualHost } from "./src/visual-sdk/TomVisualHost.tsx";
import "./src/web/theme/tokens.css";

const VisualTestApp = testPlugin.app("app");
const testMessages = testPlugin.messages({ en: { app: "Tom Visual SDK Test" } });

function VisualSdkHarness(): JSX.Element {
	const [calls, setCalls] = useState<string[]>([]);
	const [pinnedIds, setPinnedIds] = useState<string[]>([]);
	const [loopSummary, setLoopSummary] = useState<string>("none");

	const mixer = useMemo(() => new StemMixer({ durationSec: 64 }), []);
	const loopController = useMemo(() => new LoopController({ totalBars: 8, tempoBpm: 120, beatsPerBar: 4 }), []);

	const handleSdkCall = useCallback(
		(method: VisualSdkMethod, params: unknown) => {
			setCalls((prev) => [...prev, method]);

			if (method === "setLoop" && typeof params === "object" && params !== null) {
				const rec = params as { startBar?: number; endBar?: number };
				setLoopSummary(String(rec.startBar) + "-" + String(rec.endBar));
			}
		},
		[],
	);

	const handlePin = useCallback(async (input: PinVisualInput): Promise<PinnedVisualSummary> => {
		setPinnedIds((prev) => [...prev, input.entityKind + ":" + input.entityId + ":" + input.visualId]);

		return {
			entityKind: input.entityKind,
			entityId: input.entityId,
			visualId: input.visualId,
			title: input.title,
		};
	}, []);

	return (
		<div className="tom-root" data-tom-theme="light" style={{ padding: "16px", overflow: "auto", display: "flex", flexDirection: "column", gap: "16px" }}>
			<div style={{ display: "flex", gap: "12px", fontSize: "12px" }}>
				<span data-test-sdk-calls="true">{calls.join(",")}</span>
				<span data-test-loop="true">{loopSummary}</span>
				<span data-test-pinned="true">{pinnedIds.join(",")}</span>
			</div>

			<TomVisualHost
				title={CIRCLE_OF_FIFTHS_VISUAL.title}
				visualId={CIRCLE_OF_FIFTHS_VISUAL.id}
				entityKind="skill"
				entityId="tritone-substitution"
				html={CIRCLE_OF_FIFTHS_VISUAL.html}
				height={420}
				mixer={mixer}
				loopController={loopController}
				onPin={handlePin}
				onSdkCall={handleSdkCall}
			/>

			<TomVisualHost
				title={BOSSA_VOICE_LEADING_VISUAL.title}
				visualId={BOSSA_VOICE_LEADING_VISUAL.id}
				entityKind="genre"
				entityId="bossa-nova"
				html={BOSSA_VOICE_LEADING_VISUAL.html}
				height={460}
				mixer={mixer}
				loopController={loopController}
				onPin={handlePin}
				onSdkCall={handleSdkCall}
			/>
		</div>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: VisualTestApp,
		title: testMessages.message("app"),
		icon: MenuBookIcon,
		component: VisualSdkHarness,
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

			await page.open("/?app=pedroklein.tom-visual-sdk-test.app");
		});

		after(async () => {
			await page.close(context);

			if (harnessDir.length > 0) {
				await rm(harnessDir, { recursive: true, force: true });
			}
		});

		it("renders Circle of Fifths in sandboxed iframe, clicks G7 -> highlights Db7, plays chords, engraves real SVG, and pins to library", async () => {
			await page.browser.wait(`document.querySelectorAll('[data-tom-visual-iframe="true"]').length === 2`);

			// Wait until Circle of Fifths nodes are mounted inside the sandboxed iframe
			const nodeCount = await evaluateInVisualIframe<number>(
				page,
				"circle-of-fifths",
				`(async () => {
				for (let i = 0; i < 60; i += 1) {
					if (document.querySelectorAll('[data-cof-chord]').length > 0) { break; }
					await new Promise((r) => setTimeout(r, 50));
				}
				return document.querySelectorAll('[data-cof-chord]').length;
			})()`,
			);

			assert.equal(nodeCount, 12);

			// Click G7 inside the sandboxed iframe
			await evaluateInVisualIframe<unknown>(
				page,
				"circle-of-fifths",
				`document.querySelector('[data-cof-chord="G7"]').dispatchEvent(new MouseEvent("click", { bubbles: true }))`,
			);

			// Verify host received playChord and renderAlphaTex calls over postMessage
			await page.browser.wait(
				`(document.querySelector('[data-test-sdk-calls="true"]')?.textContent ?? "").includes("playChord") && (document.querySelector('[data-test-sdk-calls="true"]')?.textContent ?? "").includes("renderAlphaTex")`,
			);

			// Verify Db7 is highlighted as tritone sub and real alphaTab SVG rendered inside the iframe
			const cofState = await evaluateInVisualIframe<{
				readonly tritoneRole: string | null;
				readonly tritoneText: string;
				readonly hasSvg: boolean;
			}>(
				page,
				"circle-of-fifths",
				`(async () => {
				for (let i = 0; i < 40; i += 1) {
					if (document.querySelector('[data-cof-score] svg')) { break; }
					await new Promise((r) => setTimeout(r, 50));
				}
				return {
					tritoneRole: document.querySelector('[data-cof-chord="Db7"]')?.getAttribute("data-role") ?? null,
					tritoneText: document.querySelector('[data-cof-tritone]')?.textContent ?? "",
					hasSvg: document.querySelector('[data-cof-score] svg') !== null,
				};
			})()`,
			);

			assert.equal(cofState.tritoneRole, "tritone");
			assert.match(cofState.tritoneText, /Db7/);
			assert.equal(cofState.hasSvg, true, "expected real engraved alphaTab SVG inside Circle of Fifths iframe");

			// Click Pin to Library button on the Circle of Fifths host card
			await page.browser.click(
				`[data-tom-visual-id="${CIRCLE_OF_FIFTHS_VISUAL.id}"] [data-tom-visual-pin-btn="true"]`,
			);

			await page.browser.wait(
				`document.querySelector('[data-tom-visual-id="${CIRCLE_OF_FIFTHS_VISUAL.id}"] [data-tom-visual-pin-btn="true"]')?.getAttribute("data-tom-visual-pin-state") === "pinned"`,
			);

			const pinnedText = await page.browser.text('[data-test-pinned="true"]');
			assert.match(pinnedText, /skill:tritone-substitution:circle-of-fifths-tritone/);

			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});

		it("renders Bossa Nova 4-Voice Leading Ribbon in sandboxed iframe, plays bar voices, engraves SVG, and triggers stem loop via postMessage", async () => {
			// Click Bar 2 (A7(b13) with chromatic C#) inside the sandboxed iframe
			await evaluateInVisualIframe<unknown>(
				page,
				"bossa-voice-leading",
				`document.querySelector('[data-vl-bar="2"]').click()`,
			);

			// Click Loop Bars 1-3 button inside the sandboxed iframe
			await evaluateInVisualIframe<unknown>(
				page,
				"bossa-voice-leading",
				`document.querySelector('[data-vl-loop-inner]').click()`,
			);

			// Host should receive setLoop(1, 3) over postMessage
			await page.browser.wait(`document.querySelector('[data-test-loop="true"]')?.textContent === "1-3"`);

			const vlState = await evaluateInVisualIframe<{
				readonly transportText: string;
				readonly activeBarText: string;
				readonly hasSvg: boolean;
			}>(
				page,
				"bossa-voice-leading",
				`(async () => {
				for (let i = 0; i < 40; i += 1) {
					if (document.querySelector('[data-vl-score] svg') && (document.querySelector('[data-vl-transport]')?.textContent ?? "").includes("1-3")) { break; }
					await new Promise((r) => setTimeout(r, 50));
				}
				return {
					transportText: document.querySelector('[data-vl-transport]')?.textContent ?? "",
					activeBarText: document.querySelector('[data-vl-active-bar]')?.textContent ?? "",
					hasSvg: document.querySelector('[data-vl-score] svg') !== null,
				};
			})()`,
			);

			assert.match(vlState.transportText, /Bars 1-3/);
			assert.match(vlState.activeBarText, /Bar 2: A7\(b13\)/);
			assert.equal(vlState.hasSvg, true, "expected real engraved alphaTab SVG inside Voice Leading iframe");

			// Pin the Voice Leading visual too
			await page.browser.click(
				`[data-tom-visual-id="${BOSSA_VOICE_LEADING_VISUAL.id}"] [data-tom-visual-pin-btn="true"]`,
			);

			await page.browser.wait(
				`document.querySelector('[data-tom-visual-id="${BOSSA_VOICE_LEADING_VISUAL.id}"] [data-tom-visual-pin-btn="true"]')?.getAttribute("data-tom-visual-pin-state") === "pinned"`,
			);

			const pinnedText = await page.browser.text('[data-test-pinned="true"]');
			assert.match(pinnedText, /genre:bossa-nova:bossa-4-voice-leading/);

			assert.deepEqual(page.browser.errors, []);
			assert.deepEqual(page.server.errors, []);
		});
	},
);

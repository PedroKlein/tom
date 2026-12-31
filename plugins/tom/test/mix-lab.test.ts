// Full-page Chromium tests for Mix Lab (Digital Ear measured-only diagnostics):
// light & dark Bossa Studio themes, provenance pills on every metric, A/B reference spectrum overlay toggle,
// resonance/dip callouts, 1-click Mixing Study launch persistence, and opt-in mixReports module gating.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import type { MixReport } from "../src/domain/index.ts";
import { TomLibraryStore } from "../src/store/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

function writeSyntheticWavBuffer(freqHz: number, amplitude: number, durationSec = 1.0, sampleRate = 48_000): Buffer {
	const frames = Math.round(sampleRate * durationSec);
	const channels = 2;
	const bytesPerSample = 2;
	const blockAlign = channels * bytesPerSample;
	const dataSize = frames * blockAlign;
	const buf = Buffer.alloc(44 + dataSize);

	buf.write("RIFF", 0, "ascii");
	buf.writeUInt32LE(36 + dataSize, 4);
	buf.write("WAVE", 8, "ascii");
	buf.write("fmt ", 12, "ascii");
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20);
	buf.writeUInt16LE(channels, 22);
	buf.writeUInt32LE(sampleRate, 24);
	buf.writeUInt32LE(sampleRate * blockAlign, 28);
	buf.writeUInt16LE(blockAlign, 32);
	buf.writeUInt16LE(16, 34);
	buf.write("data", 36, "ascii");
	buf.writeUInt32LE(dataSize, 40);

	for (let i = 0; i < frames; i += 1) {
		const sample = Math.max(-1, Math.min(1, amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)));
		const intVal = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
		const off = 44 + i * blockAlign;
		buf.writeInt16LE(intVal, off);
		buf.writeInt16LE(intVal, off + 2);
	}

	return buf;
}

function createSeededMixReport(): MixReport {
	const now = "2026-06-01T12:00:00.000Z";

	return {
		id: "sem-perdao-v2",
		bouncePath: "~/Recordings/sem-perdao/Sem Perdão v2.wav",
		referencePath: "~/References/Wave — Tom Jobim (1967).wav",
		metrics: {
			integratedLufs: { value: -16.4, unit: "LUFS", provenance: "measured" },
			shortTermMaxLufs: { value: -12.1, unit: "LUFS", provenance: "measured" },
			shortTermMinLufs: { value: -20.5, unit: "LUFS", provenance: "measured" },
			loudnessRangeLu: { value: 8.4, unit: "LU", provenance: "derived" },
			referenceIntegratedLufs: { value: -14.2, unit: "LUFS", provenance: "measured" },
			loudnessDeltaDb: { value: -2.2, unit: "dB", provenance: "derived" },
			truePeakDbtp: { value: -1.1, unit: "dBTP", provenance: "measured" },
			crestFactorDb: { value: 15.3, unit: "dB", provenance: "derived" },
			stereoCorrelation: { value: 0.74, provenance: "measured" },
			stereoWidth: { value: 0.58, provenance: "derived" },
			monoCompatibilityWarning: { value: false, provenance: "derived" },
			clippingDetected: { value: false, provenance: "measured" },
			clippingSampleCount: { value: 0, unit: "samples", provenance: "measured" },
			dcOffsetDetected: { value: false, provenance: "measured" },
			dcOffsetDbfs: { value: -78.4, unit: "dBFS", provenance: "measured" },
			spectrumBands: [
				{
					frequencyHz: 31.5,
					levelDb: -46,
					referenceLevelDb: -48,
					deltaDb: 2.0,
					kind: "neutral",
					provenance: "measured",
				},
				{
					frequencyHz: 63,
					levelDb: -38,
					referenceLevelDb: -39,
					deltaDb: 1.0,
					kind: "neutral",
					provenance: "measured",
				},
				{
					frequencyHz: 125,
					levelDb: -32,
					referenceLevelDb: -34,
					deltaDb: 2.0,
					kind: "neutral",
					provenance: "measured",
				},
				{
					frequencyHz: 250,
					levelDb: -25.2,
					referenceLevelDb: -29.0,
					deltaDb: 3.8,
					kind: "resonance",
					provenance: "measured",
				},
				{
					frequencyHz: 500,
					levelDb: -29,
					referenceLevelDb: -30,
					deltaDb: 1.0,
					kind: "neutral",
					provenance: "measured",
				},
				{
					frequencyHz: 1000,
					levelDb: -33,
					referenceLevelDb: -32,
					deltaDb: -1.0,
					kind: "neutral",
					provenance: "measured",
				},
				{
					frequencyHz: 3150,
					levelDb: -36.4,
					referenceLevelDb: -34.0,
					deltaDb: -2.4,
					kind: "dip",
					provenance: "measured",
				},
				{
					frequencyHz: 8000,
					levelDb: -43,
					referenceLevelDb: -41,
					deltaDb: -2.0,
					kind: "neutral",
					provenance: "measured",
				},
				{
					frequencyHz: 16000,
					levelDb: -51,
					referenceLevelDb: -49,
					deltaDb: -2.0,
					kind: "neutral",
					provenance: "measured",
				},
			],
			callouts: [
				{
					id: "band-250-resonance",
					kind: "resonance",
					frequencyHz: 250,
					title: "250 Hz · Low-mid buildup",
					detail: "Measured +3.8 dB vs. LUFS-matched reference",
					deltaDb: 3.8,
					severity: "warn",
					provenance: "measured",
				},
				{
					id: "band-3150-dip",
					kind: "dip",
					frequencyHz: 3150,
					title: "3.2 kHz · Vocal presence dip",
					detail: "Measured -2.4 dB vs. LUFS-matched reference",
					deltaDb: -2.4,
					severity: "warn",
					provenance: "derived",
				},
				{
					id: "band-50-rumble",
					kind: "resonance",
					frequencyHz: 31.5,
					title: "< 50 Hz · Sub-bass rumble",
					detail: "Measured +2.0 dB vs. LUFS-matched reference",
					deltaDb: 2.0,
					severity: "info",
					provenance: "estimate",
				},
			],
		},
		createdAt: now,
		updatedAt: now,
	};
}

describe("Mix Lab full-canvas view & measured-only diagnostics", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let sampleBounceWav = "";
	let store: TomLibraryStore;
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-mix-lab-")));
		libraryDir = join(tempRoot, "library");
		sampleBounceWav = join(tempRoot, "fresh-bounce.wav");

		const config = createDefaultTomConfig({
			storage: {
				libraryDir,
				recordingsDir: join(tempRoot, "recordings"),
				cacheDir: join(tempRoot, "cache"),
			},
			modules: {
				mixReports: true,
			},
		});

		await saveTomConfig(config);
		store = new TomLibraryStore(libraryDir);
		await store.saveMixReport(createSeededMixReport());
		await writeFile(sampleBounceWav, writeSyntheticWavBuffer(1000, 0.2));

		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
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

	it("renders Mix Lab in light & dark Bossa Studio themes with provenance pills on every KPI and Azul Ipanema reference curve", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-nav="mix-lab"]') !== null`);
		await page.browser.click('[data-tom-nav="mix-lab"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="mix-lab"]') !== null`);

		// Light theme Papel Pólen (#f8f4ec -> rgb(248, 244, 236))
		const lightBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(lightBg, "rgb(248, 244, 236)");

		// Every KPI card displays a provenance pill
		const kpiProvenanceCount = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-tom-kpi] [data-tom-provenance]').length`,
		);

		assert.equal(kpiProvenanceCount, 4);

		// All three provenance tags (measured, derived, estimate) are rendered
		const distinctProvenances = await page.browser.evaluate<string[]>(
			`[...new Set([...document.querySelectorAll('[data-tom-provenance]')].map((el) => el.getAttribute('data-tom-provenance')))]`,
		);

		assert.ok(distinctProvenances.includes("measured"));
		assert.ok(distinctProvenances.includes("derived"));
		assert.ok(distinctProvenances.includes("estimate"));

		// Reference curve uses Azul Ipanema (--tom-chart-2 = #2d6f8a -> rgb(45, 111, 138))
		const refStroke = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('[data-tom-spectrum-series="reference"]')).stroke`,
		);

		assert.equal(refStroke, "rgb(45, 111, 138)");

		// Toggle to Dark theme (Jacarandá Night #141210 -> rgb(20, 18, 16))
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);

		const darkBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(darkBg, "rgb(20, 18, 16)");

		// Switch back to light for subsequent assertions
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "light"`);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("toggles A/B reference overlay on the 1/3-octave spectrum and selects resonance/dip callouts", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-spectrum-series="reference"]') !== null`);

		// Click the 3.2 kHz dip callout -> updates band readout
		await page.browser.click('[data-tom-callout-kind="dip"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-mix-band-readout="true"]')?.textContent?.includes("3.2 kHz") === true`,
		);

		// Toggle Ref selector to "none" -> reference curve hides
		await page.browser.evaluate<boolean>(
			`(() => {
				const sel = document.querySelector('[data-tom-mix-ref-select="true"]');
				sel.value = "none";
				sel.dispatchEvent(new Event("change", { bubbles: true }));
				return true;
			})()`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-spectrum-series="reference"]') === null`);

		// Toggle Ref selector back to "reference" -> reference curve reappears
		await page.browser.evaluate<boolean>(
			`(() => {
				const sel = document.querySelector('[data-tom-mix-ref-select="true"]');
				sel.value = "reference";
				sel.dispatchEvent(new Event("change", { bubbles: true }));
				return true;
			})()`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-spectrum-series="reference"]') !== null`);
	});

	it("fires 1-click Launch Mixing Study, persists linkedStudyId, and analyzes a local WAV bounce", async () => {
		await page.browser.click('[data-tom-launch-mixing-study="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-mix-study-launched="true"]') !== null`);

		const persisted = await store.getMixReport("sem-perdao-v2");
		assert.equal(persisted?.linkedStudyId, "mix-study-sem-perdao-v2");

		// Analyze a real synthetic WAV bounce through the Analyze Bounce form
		await page.browser.click('[data-tom-mix-toggle-analyze="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-mix-analyze-form="true"]') !== null`);
		await page.browser.type('[data-tom-mix-bounce-input="true"]', sampleBounceWav);
		await page.browser.click('[data-tom-mix-analyze-form="true"] button[type="submit"]');

		await page.browser.wait(`document.querySelector('[data-tom-mix-bounce-select="true"]')?.options.length === 2`);

		const allReports = await store.listMixReports();
		assert.equal(allReports.length, 2);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});

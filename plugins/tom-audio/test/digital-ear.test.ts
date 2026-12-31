import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createTomAudioServerHarness } from "../server.ts";
import {
	analyzeMix,
	type CommandRunner,
	type DigitalEarAnalysisResult,
	DigitalEarError,
	ISO_THIRD_OCTAVE_BANDS_HZ,
	METRIC_PROVENANCES,
	writeWavFile,
} from "../src/index.ts";
import { createTomAudioWorkerTools } from "../worker.ts";

const SAMPLE_RATE = 48_000;
const DURATION_SEC = 3.5;
const FRAMES = Math.round(SAMPLE_RATE * DURATION_SEC);

function makeSineChannel(
	freqHz: number,
	amplitude: number,
	options: {
		readonly phaseRad?: number;
		readonly dcOffset?: number;
		readonly hardClip?: boolean;
		readonly extraTone?: { readonly freqHz: number; readonly amplitude: number };
	} = {},
): Float64Array {
	const data = new Float64Array(FRAMES);
	const phase = options.phaseRad ?? 0;
	const dc = options.dcOffset ?? 0;

	for (let i = 0; i < FRAMES; i += 1) {
		const t = i / SAMPLE_RATE;
		let sample = amplitude * Math.sin(2 * Math.PI * freqHz * t + phase) + dc;

		if (options.extraTone !== undefined) {
			sample += options.extraTone.amplitude * Math.sin(2 * Math.PI * options.extraTone.freqHz * t);
		}

		if (options.hardClip === true) {
			sample = Math.max(-1, Math.min(1, sample));
		}

		data[i] = sample;
	}

	return data;
}

function assertAllProvenanceValid(result: DigitalEarAnalysisResult): void {
	const allowed = new Set<string>(METRIC_PROVENANCES);
	const m = result.metrics;

	assert.ok(allowed.has(m.integratedLufs.provenance));
	assert.ok(allowed.has(m.shortTermMaxLufs.provenance));
	assert.ok(allowed.has(m.shortTermMinLufs.provenance));
	assert.ok(allowed.has(m.loudnessRangeLu.provenance));
	assert.ok(allowed.has(m.truePeakDbtp.provenance));
	assert.ok(allowed.has(m.crestFactorDb.provenance));
	assert.ok(allowed.has(m.stereoCorrelation.provenance));
	assert.ok(allowed.has(m.stereoWidth.provenance));
	assert.ok(allowed.has(m.monoCompatibilityWarning.provenance));
	assert.ok(allowed.has(m.clippingDetected.provenance));
	assert.ok(allowed.has(m.clippingSampleCount.provenance));
	assert.ok(allowed.has(m.dcOffsetDetected.provenance));
	assert.ok(allowed.has(m.dcOffsetDbfs.provenance));

	if (m.referenceIntegratedLufs !== undefined) {
		assert.ok(allowed.has(m.referenceIntegratedLufs.provenance));
	}

	if (m.loudnessDeltaDb !== undefined) {
		assert.ok(allowed.has(m.loudnessDeltaDb.provenance));
	}

	assert.equal(m.spectrumBands.length, ISO_THIRD_OCTAVE_BANDS_HZ.length);

	for (const band of m.spectrumBands) {
		assert.ok(allowed.has(band.provenance));
	}

	for (const callout of m.callouts) {
		assert.ok(allowed.has(callout.provenance));
	}
}

describe("Digital Ear measured-only DSP analyzer", () => {
	let tempDir = "";
	let sine14Path = "";
	let clippedPath = "";
	let dcOffsetPath = "";
	let outOfPhasePath = "";
	let bounce250BoostPath = "";
	let refFlatPath = "";

	before(async () => {
		tempDir = await realpath(await mkdtemp(join(tmpdir(), "tom-digital-ear-")));
		sine14Path = join(tempDir, "sine-minus14dbfs-1khz.wav");
		clippedPath = join(tempDir, "hard-clipped.wav");
		dcOffsetPath = join(tempDir, "dc-offset.wav");
		outOfPhasePath = join(tempDir, "out-of-phase.wav");
		bounce250BoostPath = join(tempDir, "bounce-250hz-boost.wav");
		refFlatPath = join(tempDir, "ref-1khz-clean.wav");

		// 1. -14 dBFS peak 1 kHz stereo sine (ITU-R BS.1770-4 integrated LUFS = -14.69 LUFS)
		const amp14 = 10 ** (-14 / 20);
		const sine14 = makeSineChannel(1000, amp14);
		await writeWavFile(sine14Path, { sampleRate: SAMPLE_RATE, channelData: [sine14, sine14], bitDepth: 32 });

		// 2. Hard-clipped stereo WAV
		const clipped = makeSineChannel(440, 1.35, { hardClip: true });
		await writeWavFile(clippedPath, { sampleRate: SAMPLE_RATE, channelData: [clipped, clipped], bitDepth: 16 });

		// 3. DC-offset stereo WAV (+0.15 bias -> ~ -16.48 dBFS)
		const dcBias = makeSineChannel(440, 0.2, { dcOffset: 0.15 });
		await writeWavFile(dcOffsetPath, { sampleRate: SAMPLE_RATE, channelData: [dcBias, dcBias], bitDepth: 32 });

		// 4. Out-of-phase stereo WAV (L = +sin, R = -sin -> correlation = -1.0)
		const left = makeSineChannel(440, 0.25);
		const right = makeSineChannel(440, 0.25, { phaseRad: Math.PI });
		await writeWavFile(outOfPhasePath, { sampleRate: SAMPLE_RATE, channelData: [left, right], bitDepth: 32 });

		// 5. A/B reference comparison: bounce with strong 250 Hz resonance vs. reference with 1 kHz + soft 250 Hz
		const bounce250 = makeSineChannel(1000, 0.12, { extraTone: { freqHz: 250, amplitude: 0.24 } });
		const refClean = makeSineChannel(1000, 0.18, { extraTone: { freqHz: 250, amplitude: 0.04 } });

		await writeWavFile(bounce250BoostPath, {
			sampleRate: SAMPLE_RATE,
			channelData: [bounce250, bounce250],
			bitDepth: 32,
		});

		await writeWavFile(refFlatPath, { sampleRate: SAMPLE_RATE, channelData: [refClean, refClean], bitDepth: 32 });
	});

	after(async () => {
		if (tempDir.length > 0) {
			await rm(tempDir, { recursive: true, force: true });
		}
	});

	it("measures exact ITU-R BS.1770-4 LUFS, True Peak, stereo correlation, and 1/3-octave spectrum via isolated uv run", async () => {
		const result = await analyzeMix({
			bouncePath: sine14Path,
			engine: "uv-python",
		});

		assert.equal(result.engine, "uv-python");
		assert.equal(result.sampleRateHz, SAMPLE_RATE);
		assert.equal(result.channels, 2);
		assertAllProvenanceValid(result);

		// Per ITU-R BS.1770-4, a stereo 1 kHz sine at -14 dBFS peak measures -14.03 LUFS
		// (K-weighting shelf adds +0.66 dB at 1 kHz, nearly cancelling the -0.691 dB offset).
		assert.ok(
			Math.abs(result.metrics.integratedLufs.value - -14.03) < 0.15,
			`expected integratedLufs ≈ -14.03, got ${String(result.metrics.integratedLufs.value)}`,
		);

		assert.equal(result.metrics.integratedLufs.provenance, "measured");
		assert.equal(result.metrics.shortTermMaxLufs.provenance, "measured");
		assert.equal(result.metrics.loudnessRangeLu.provenance, "derived");
		assert.ok(result.metrics.loudnessRangeLu.value < 0.5);

		assert.ok(
			Math.abs(result.metrics.truePeakDbtp.value - -14.0) < 0.25,
			`expected truePeakDbtp ≈ -14.0, got ${String(result.metrics.truePeakDbtp.value)}`,
		);

		assert.equal(result.metrics.clippingDetected.value, false);
		assert.equal(result.metrics.clippingSampleCount.value, 0);
		assert.equal(result.metrics.dcOffsetDetected.value, false);
		assert.ok(result.metrics.stereoCorrelation.value > 0.99);
		assert.equal(result.metrics.stereoWidth.value, 0);
		assert.equal(result.metrics.monoCompatibilityWarning.value, false);

		const band1k = result.metrics.spectrumBands.find((b) => b.frequencyHz === 1000);
		const band250 = result.metrics.spectrumBands.find((b) => b.frequencyHz === 250);
		assert.ok(band1k !== undefined && band250 !== undefined);
		assert.ok(band1k.levelDb > band250.levelDb + 25, "1 kHz band should strongly dominate 250 Hz band");
	});

	it("detects digital clipping, DC offset, and out-of-phase mono-compatibility warnings accurately", async () => {
		const [clippedRes, dcRes, phaseRes] = await Promise.all([
			analyzeMix({ bouncePath: clippedPath, engine: "uv-python" }),
			analyzeMix({ bouncePath: dcOffsetPath, engine: "uv-python" }),
			analyzeMix({ bouncePath: outOfPhasePath, engine: "uv-python" }),
		]);

		assertAllProvenanceValid(clippedRes);
		assert.equal(clippedRes.metrics.clippingDetected.value, true);
		assert.ok(clippedRes.metrics.clippingSampleCount.value > 1000);
		assert.ok(clippedRes.metrics.callouts.some((c) => c.kind === "clipping"));

		assertAllProvenanceValid(dcRes);
		assert.equal(dcRes.metrics.dcOffsetDetected.value, true);

		assert.ok(
			Math.abs(dcRes.metrics.dcOffsetDbfs.value - -16.48) < 0.5,
			`expected dcOffsetDbfs ≈ -16.48, got ${String(dcRes.metrics.dcOffsetDbfs.value)}`,
		);

		assert.ok(dcRes.metrics.callouts.some((c) => c.kind === "dc-offset"));

		assertAllProvenanceValid(phaseRes);
		assert.ok(phaseRes.metrics.stereoCorrelation.value < -0.99);
		assert.ok(phaseRes.metrics.stereoWidth.value > 0.99);
		assert.equal(phaseRes.metrics.monoCompatibilityWarning.value, true);
		assert.ok(phaseRes.metrics.callouts.some((c) => c.kind === "mono-compatibility"));
	});

	it("computes LUFS-matched A/B reference deltas and flags 250 Hz resonance", async () => {
		const result = await analyzeMix({
			bouncePath: bounce250BoostPath,
			referencePath: refFlatPath,
			engine: "uv-python",
		});

		assertAllProvenanceValid(result);
		assert.ok(result.metrics.referenceIntegratedLufs !== undefined);
		assert.equal(result.metrics.referenceIntegratedLufs.provenance, "measured");
		assert.ok(result.metrics.loudnessDeltaDb !== undefined);
		assert.equal(result.metrics.loudnessDeltaDb.provenance, "derived");

		const band250 = result.metrics.spectrumBands.find((b) => b.frequencyHz === 250);
		assert.ok(band250 !== undefined);
		assert.equal(band250.kind, "resonance");
		assert.ok((band250.deltaDb ?? 0) > 10, `expected strong positive 250 Hz delta, got ${String(band250.deltaDb)}`);
		assert.ok(result.metrics.callouts.some((c) => c.kind === "resonance" && c.frequencyHz === 250));
	});

	it("falls back cleanly to pure-TypeScript WAV analyzer when uv is unavailable and matches ITU-R BS.1770-4", async () => {
		const missingUvRunner: CommandRunner = async () =>
			Promise.resolve({
				exitCode: 127,
				stdout: "",
				stderr: "uv: command not found",
				notFound: true,
			});

		const [sineFallback, phaseFallback, abFallback] = await Promise.all([
			analyzeMix({ bouncePath: sine14Path, runner: missingUvRunner, engine: "auto" }),
			analyzeMix({ bouncePath: outOfPhasePath, runner: missingUvRunner, engine: "auto" }),
			analyzeMix({
				bouncePath: bounce250BoostPath,
				referencePath: refFlatPath,
				runner: missingUvRunner,
				engine: "auto",
			}),
		]);

		assert.equal(sineFallback.engine, "ts-fallback");
		assertAllProvenanceValid(sineFallback);
		assert.equal(sineFallback.metrics.truePeakDbtp.provenance, "estimate");
		assert.ok(Math.abs(sineFallback.metrics.integratedLufs.value - -14.03) < 0.15);
		assert.ok(Math.abs(sineFallback.metrics.truePeakDbtp.value - -14.0) < 0.25);

		assert.ok(phaseFallback.metrics.stereoCorrelation.value < -0.99);
		assert.equal(phaseFallback.metrics.monoCompatibilityWarning.value, true);

		const band250 = abFallback.metrics.spectrumBands.find((b) => b.frequencyHz === 250);
		assert.ok(band250 !== undefined);
		assert.equal(band250.kind, "resonance");
		assert.ok((band250.deltaDb ?? 0) > 10);
	});

	it("wires analyzeMix cleanly into server and worker harnesses and rejects missing files", async () => {
		const missingRunner: CommandRunner = async () =>
			Promise.resolve({
				exitCode: 127,
				stdout: "",
				stderr: "not found",
				notFound: true,
			});

		const serverHarness = createTomAudioServerHarness({
			defaultCacheDir: tempDir,
			runner: missingRunner,
		});

		const workerTools = createTomAudioWorkerTools({ runner: missingRunner });

		const [serverRes, workerRes] = await Promise.all([
			serverHarness.analyzeMix({ bouncePath: sine14Path }),
			workerTools.analyzeMix({ bouncePath: sine14Path }),
		]);

		assert.equal(serverRes.metrics.integratedLufs.provenance, "measured");
		assert.equal(workerRes.metrics.integratedLufs.provenance, "measured");

		await assert.rejects(
			async () => analyzeMix({ bouncePath: join(tempDir, "does-not-exist.wav") }),
			DigitalEarError,
		);
	});
});

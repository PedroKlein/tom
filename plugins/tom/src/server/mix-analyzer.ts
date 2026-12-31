import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { expandHomePath } from "../config/config.ts";
import type { MixReportCallout, MixReportMetrics, SpectrumBandKind, SpectrumBandMetric } from "../domain/index.ts";

const ISO_THIRD_OCTAVE_BANDS_HZ = [
	20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150,
	4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
] as const;

const FFT_SIZE = 4096;
const CLIPPING_THRESHOLD = 0.999;
const DC_OFFSET_THRESHOLD = 0.005;
const FLOOR_DB = -120;
const NOISE_FLOOR_DB = -80;

interface WavData {
	readonly sampleRate: number;
	readonly channels: number;
	readonly frames: number;
	readonly channelData: readonly Float64Array[];
}

interface Biquad {
	readonly b0: number;
	readonly b1: number;
	readonly b2: number;
	readonly a1: number;
	readonly a2: number;
}

function roundTo(value: number, decimals = 2): number {
	const factor = 10 ** decimals;

	return Math.round(value * factor) / factor;
}

async function readWav(filePath: string): Promise<WavData> {
	const resolved = path.resolve(expandHomePath(filePath));
	await access(resolved);
	const buf = await readFile(resolved);

	if (buf.byteLength < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
		throw new Error(`Unsupported WAV file: "${filePath}"`);
	}

	let offset = 12;
	let audioFormat = 0;
	let channels = 0;
	let sampleRate = 0;
	let bitsPerSample = 0;
	let dataStart = -1;
	let dataLength = 0;

	while (offset + 8 <= buf.byteLength) {
		const chunkId = buf.toString("ascii", offset, offset + 4);
		const chunkSize = buf.readUInt32LE(offset + 4);
		const chunkData = offset + 8;

		if (chunkId === "fmt " && chunkSize >= 16 && chunkData + 16 <= buf.byteLength) {
			audioFormat = buf.readUInt16LE(chunkData);
			channels = buf.readUInt16LE(chunkData + 2);
			sampleRate = buf.readUInt32LE(chunkData + 4);
			bitsPerSample = buf.readUInt16LE(chunkData + 14);
		} else if (chunkId === "data") {
			dataStart = chunkData;
			dataLength = Math.min(chunkSize, buf.byteLength - chunkData);
			break;
		}

		offset = chunkData + chunkSize + (chunkSize % 2);
	}

	const bytesPerSample = bitsPerSample / 8;

	if (dataStart < 0 || channels < 1 || sampleRate < 1 || !Number.isInteger(bytesPerSample) || bytesPerSample < 1) {
		throw new Error(`Malformed WAV chunks in "${filePath}"`);
	}

	const stride = channels * bytesPerSample;
	const frames = Math.floor(dataLength / stride);
	const channelData = Array.from({ length: channels }, () => new Float64Array(frames));

	for (let f = 0; f < frames; f += 1) {
		const frameOff = dataStart + f * stride;

		for (let ch = 0; ch < channels; ch += 1) {
			const off = frameOff + ch * bytesPerSample;
			let s: number;

			if (audioFormat === 1 && bitsPerSample === 16) {
				s = buf.readInt16LE(off) / 32768;
			} else if (audioFormat === 3 && bitsPerSample === 32) {
				s = buf.readFloatLE(off);
			} else if (audioFormat === 1 && bitsPerSample === 32) {
				s = buf.readInt32LE(off) / 2147483648;
			} else if (audioFormat === 1 && bitsPerSample === 24) {
				let val = (buf[off] ?? 0) | ((buf[off + 1] ?? 0) << 8) | ((buf[off + 2] ?? 0) << 16);

				if ((val & 0x800000) !== 0) {
					val |= ~0xffffff;
				}

				s = val / 8388608;
			} else {
				throw new Error(`Unsupported WAV encoding in "${filePath}"`);
			}

			const target = channelData[ch];

			if (target !== undefined) {
				target[f] = s;
			}
		}
	}

	return { sampleRate, channels, frames, channelData };
}

function kWeightFilters(sr: number): readonly [Biquad, Biquad] {
	const k1 = Math.tan((Math.PI * 1681.974450955533) / sr);
	const q1 = 0.7071752369554196;
	const vh = 10 ** (3.999843853973347 / 20);
	const vb = vh ** 0.4996667741545416;
	const a01 = 1 + k1 / q1 + k1 * k1;

	const shelf: Biquad = {
		b0: (vh + (vb * k1) / q1 + k1 * k1) / a01,
		b1: (2 * (k1 * k1 - vh)) / a01,
		b2: (vh - (vb * k1) / q1 + k1 * k1) / a01,
		a1: (2 * (k1 * k1 - 1)) / a01,
		a2: (1 - k1 / q1 + k1 * k1) / a01,
	};

	const k2 = Math.tan((Math.PI * 38.13547087602444) / sr);
	const q2 = 0.5003270373238773;
	const a02 = 1 + k2 / q2 + k2 * k2;

	const hp: Biquad = {
		b0: 1 / a02,
		b1: -2 / a02,
		b2: 1 / a02,
		a1: (2 * (k2 * k2 - 1)) / a02,
		a2: (1 - k2 / q2 + k2 * k2) / a02,
	};

	return [shelf, hp];
}

function applyBiquad(input: Float64Array, b: Biquad): Float64Array {
	const out = new Float64Array(input.length);
	let z1 = 0;
	let z2 = 0;

	for (let i = 0; i < input.length; i += 1) {
		const x = input[i] ?? 0;
		const y = b.b0 * x + z1;
		z1 = b.b1 * x - b.a1 * y + z2;
		z2 = b.b2 * x - b.a2 * y;
		out[i] = y;
	}

	return out;
}

function measureLoudness(wav: WavData): {
	readonly integrated: number;
	readonly stMax: number;
	readonly stMin: number;
	readonly lra: number;
} {
	const [shelf, hp] = kWeightFilters(wav.sampleRate);
	const weighted = wav.channelData.map((ch) => applyBiquad(applyBiquad(ch, shelf), hp));

	const blocks = (size: number, hop: number): number[] => {
		const res: number[] = [];

		if (wav.frames === 0) {
			return res;
		}

		const blk = Math.min(size, wav.frames);
		const step = Math.max(1, hop);

		for (let start = 0; start + blk <= wav.frames; start += step) {
			let sum = 0;

			for (const ch of weighted) {
				let sq = 0;

				for (let i = start; i < start + blk; i += 1) {
					const v = ch[i] ?? 0;
					sq += v * v;
				}

				sum += sq / blk;
			}

			res.push(sum);
		}

		return res;
	};

	const hop = Math.max(1, Math.round(wav.sampleRate * 0.1));
	const absThresh = 10 ** ((-70 + 0.691) / 10);
	const e400 = blocks(Math.round(wav.sampleRate * 0.4), hop).filter((e) => e > absThresh);
	let integrated = FLOOR_DB;

	if (e400.length > 0) {
		const mean1 = e400.reduce((a, b) => a + b, 0) / e400.length;
		const relThresh = 10 ** ((-0.691 + 10 * Math.log10(mean1) - 10 + 0.691) / 10);
		const gated = e400.filter((e) => e > relThresh);

		if (gated.length > 0) {
			integrated = -0.691 + 10 * Math.log10(gated.reduce((a, b) => a + b, 0) / gated.length);
		}
	}

	const e3s = blocks(Math.round(wav.sampleRate * 3.0), hop).filter((e) => e > absThresh);
	const stLufs = e3s.map((e) => -0.691 + 10 * Math.log10(e));

	if (stLufs.length === 0) {
		return {
			integrated: roundTo(integrated),
			stMax: roundTo(integrated),
			stMin: roundTo(integrated),
			lra: 0,
		};
	}

	const sorted = [...stLufs].sort((a, b) => a - b);
	const stMin = sorted[0] ?? integrated;
	const stMax = sorted[sorted.length - 1] ?? integrated;
	const meanSt = -0.691 + 10 * Math.log10(e3s.reduce((a, b) => a + b, 0) / e3s.length);
	const lraVals = sorted.filter((v) => v >= meanSt - 20);
	const p10 = lraVals[Math.floor(0.1 * Math.max(0, lraVals.length - 1))] ?? 0;
	const p95 = lraVals[Math.floor(0.95 * Math.max(0, lraVals.length - 1))] ?? 0;

	return {
		integrated: roundTo(integrated),
		stMax: roundTo(stMax),
		stMin: roundTo(stMin),
		lra: lraVals.length >= 2 ? roundTo(Math.max(0, p95 - p10)) : 0,
	};
}

function fftRadix2(real: Float64Array, imag: Float64Array): void {
	const n = real.length;
	let j = 0;

	for (let i = 1; i < n; i += 1) {
		let bit = n >> 1;

		while ((j & bit) !== 0) {
			j ^= bit;
			bit >>= 1;
		}

		j ^= bit;

		if (i < j) {
			const tr = real[i] ?? 0;
			const ti = imag[i] ?? 0;
			real[i] = real[j] ?? 0;
			imag[i] = imag[j] ?? 0;
			real[j] = tr;
			imag[j] = ti;
		}
	}

	for (let len = 2; len <= n; len <<= 1) {
		const half = len >> 1;
		const ang = (-2 * Math.PI) / len;
		const wrStep = Math.cos(ang);
		const wiStep = Math.sin(ang);

		for (let start = 0; start < n; start += len) {
			let wr = 1;
			let wi = 0;

			for (let k = 0; k < half; k += 1) {
				const u = start + k;
				const v = u + half;
				const vr = real[v] ?? 0;
				const vi = imag[v] ?? 0;
				const tr = wr * vr - wi * vi;
				const ti = wr * vi + wi * vr;
				const ur = real[u] ?? 0;
				const ui = imag[u] ?? 0;
				real[u] = ur + tr;
				imag[u] = ui + ti;
				real[v] = ur - tr;
				imag[v] = ui - ti;
				const nextWr = wr * wrStep - wi * wiStep;
				wi = wr * wiStep + wi * wrStep;
				wr = nextWr;
			}
		}
	}
}

function measureThirdOctave(wav: WavData): number[] {
	const mono = new Float64Array(wav.frames);

	for (let i = 0; i < wav.frames; i += 1) {
		let sum = 0;

		for (const ch of wav.channelData) {
			sum += ch[i] ?? 0;
		}

		mono[i] = sum / wav.channels;
	}

	const hann = new Float64Array(FFT_SIZE);
	let winSum = 0;

	for (let i = 0; i < FFT_SIZE; i += 1) {
		const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
		hann[i] = w;
		winSum += w;
	}

	const halfBins = FFT_SIZE / 2 + 1;
	const avgPower = new Float64Array(halfBins);
	const hop = FFT_SIZE / 2;
	const frames = Math.max(1, Math.floor((Math.max(mono.length, FFT_SIZE) - FFT_SIZE) / hop) + 1);
	const real = new Float64Array(FFT_SIZE);
	const imag = new Float64Array(FFT_SIZE);
	const scale = 2 / (winSum * winSum);

	for (let f = 0; f < frames; f += 1) {
		const start = f * hop;
		real.fill(0);
		imag.fill(0);

		for (let i = 0; i < FFT_SIZE; i += 1) {
			real[i] = (start + i < mono.length ? (mono[start + i] ?? 0) : 0) * (hann[i] ?? 0);
		}

		fftRadix2(real, imag);

		for (let b = 0; b < halfBins; b += 1) {
			const re = real[b] ?? 0;
			const im = imag[b] ?? 0;
			avgPower[b] = (avgPower[b] ?? 0) + (re * re + im * im) * scale;
		}
	}

	for (let b = 0; b < halfBins; b += 1) {
		avgPower[b] = (avgPower[b] ?? 0) / frames;
	}

	const binHz = wav.sampleRate / FFT_SIZE;
	const factor = 2 ** (1 / 6);

	return ISO_THIRD_OCTAVE_BANDS_HZ.map((centerHz) => {
		const startBin = Math.max(1, Math.floor(centerHz / factor / binHz));
		const endBin = Math.min(halfBins - 1, Math.ceil((centerHz * factor) / binHz));
		let p = 0;

		for (let b = startBin; b <= endBin; b += 1) {
			p += avgPower[b] ?? 0;
		}

		return p <= 1e-12 ? FLOOR_DB : roundTo(Math.max(FLOOR_DB, 10 * Math.log10(p)));
	});
}

function formatFreq(hz: number): string {
	return hz >= 1000 ? `${String(roundTo(hz / 1000, 1))} kHz` : `${String(hz)} Hz`;
}

export async function analyzeLocalWavMix(bouncePath: string, referencePath?: string): Promise<MixReportMetrics> {
	const bounce = await readWav(bouncePath);
	const loudness = measureLoudness(bounce);
	const bounceLevels = measureThirdOctave(bounce);

	let maxPeak = 0;
	let clippingCount = 0;
	let sum = 0;
	let sumSq = 0;
	let count = 0;

	for (const ch of bounce.channelData) {
		for (const s of ch) {
			const a = Math.abs(s);

			if (a > maxPeak) {
				maxPeak = a;
			}

			if (a >= CLIPPING_THRESHOLD) {
				clippingCount += 1;
			}

			sum += s;
			sumSq += s * s;
			count += 1;
		}
	}

	const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
	const dcLinear = count > 0 ? sum / count : 0;
	const peakDb = maxPeak > 1e-6 ? roundTo(20 * Math.log10(maxPeak)) : FLOOR_DB;
	const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : FLOOR_DB;
	const crestDb = rms > 1e-6 ? roundTo(Math.max(0, peakDb - rmsDb)) : 0;
	const dcDetected = Math.abs(dcLinear) >= DC_OFFSET_THRESHOLD;
	const dcDbfs = Math.abs(dcLinear) > 1e-6 ? roundTo(20 * Math.log10(Math.abs(dcLinear))) : FLOOR_DB;

	let correlation = 1;

	if (bounce.channels >= 2 && bounce.frames > 0) {
		const left = bounce.channelData[0];
		const right = bounce.channelData[1];

		if (left !== undefined && right !== undefined) {
			let ml = 0;
			let mr = 0;

			for (let i = 0; i < bounce.frames; i += 1) {
				ml += left[i] ?? 0;
				mr += right[i] ?? 0;
			}

			ml /= bounce.frames;
			mr /= bounce.frames;

			let cov = 0;
			let vl = 0;
			let vr = 0;

			for (let i = 0; i < bounce.frames; i += 1) {
				const dl = (left[i] ?? 0) - ml;
				const dr = (right[i] ?? 0) - mr;
				cov += dl * dr;
				vl += dl * dl;
				vr += dr * dr;
			}

			const denom = Math.sqrt(vl * vr);
			correlation = denom > 1e-12 ? roundTo(Math.max(-1, Math.min(1, cov / denom)), 3) : 1;
		}
	}

	const stereoWidth = roundTo(Math.max(0, Math.min(1, (1 - correlation) / 2)), 3);
	const monoWarning = correlation < 0;

	let refLufs: number | undefined;
	let loudnessDelta: number | undefined;
	let refLevels: number[] | undefined;

	if (referencePath !== undefined && referencePath.trim().length > 0) {
		const refWav = await readWav(referencePath);
		refLufs = measureLoudness(refWav).integrated;
		loudnessDelta = roundTo(loudness.integrated - refLufs);
		refLevels = measureThirdOctave(refWav);
	}

	const spectrumBands: SpectrumBandMetric[] = [];
	const callouts: MixReportCallout[] = [];

	for (let i = 0; i < ISO_THIRD_OCTAVE_BANDS_HZ.length; i += 1) {
		const frequencyHz = ISO_THIRD_OCTAVE_BANDS_HZ[i] ?? 1000;
		const levelDb = bounceLevels[i] ?? FLOOR_DB;
		let referenceLevelDb: number | undefined;
		let deltaDb: number | undefined;
		let kind: SpectrumBandKind = "neutral";

		if (refLevels?.[i] !== undefined) {
			const rawRef = refLevels[i] ?? FLOOR_DB;
			referenceLevelDb = rawRef <= FLOOR_DB + 1 ? FLOOR_DB : roundTo(rawRef + (loudnessDelta ?? 0));
			deltaDb = roundTo(levelDb - referenceLevelDb);

			if (deltaDb >= 2.5 && levelDb > NOISE_FLOOR_DB) {
				kind = "resonance";
			} else if (deltaDb <= -2.5 && referenceLevelDb > NOISE_FLOOR_DB) {
				kind = "dip";
			}
		} else {
			const neighbors: number[] = [];

			for (let d = -3; d <= 3; d += 1) {
				if (d !== 0) {
					const val = bounceLevels[i + d];

					if (val !== undefined && val > NOISE_FLOOR_DB) {
						neighbors.push(val);
					}
				}
			}

			if (neighbors.length >= 2) {
				const sorted = [...neighbors].sort((a, b) => a - b);
				const med = sorted[Math.floor(sorted.length / 2)] ?? FLOOR_DB;
				const localDelta = roundTo(levelDb - med);

				if (localDelta >= 3 && levelDb > NOISE_FLOOR_DB) {
					kind = "resonance";
					deltaDb = localDelta;
				} else if (localDelta <= -3 && med > NOISE_FLOOR_DB) {
					kind = "dip";
					deltaDb = localDelta;
				}
			}
		}

		spectrumBands.push({
			frequencyHz,
			levelDb,
			...(referenceLevelDb !== undefined ? { referenceLevelDb } : {}),
			...(deltaDb !== undefined ? { deltaDb } : {}),
			kind,
			provenance: "measured",
		});
	}

	const topFlagged = spectrumBands
		.filter((b) => b.kind !== "neutral" && b.deltaDb !== undefined)
		.sort((a, b) => Math.abs(b.deltaDb ?? 0) - Math.abs(a.deltaDb ?? 0))
		.slice(0, 6);

	for (const band of topFlagged) {
		const delta = band.deltaDb ?? 0;
		const sign = delta >= 0 ? "+" : "";

		callouts.push({
			id: `band-${String(band.frequencyHz)}-${band.kind}`,
			kind: band.kind === "resonance" ? "resonance" : "dip",
			frequencyHz: band.frequencyHz,
			title:
				band.kind === "resonance"
					? `${formatFreq(band.frequencyHz)} · Spectral prominence`
					: `${formatFreq(band.frequencyHz)} · Spectral dip`,
			detail:
				band.referenceLevelDb !== undefined
					? `Measured ${sign}${String(delta)} dB vs. LUFS-matched reference`
					: `Measured ${sign}${String(delta)} dB vs. neighboring 1/3-octave bands`,
			deltaDb: delta,
			severity: Math.abs(delta) >= 5 ? "bad" : "warn",
			provenance: "derived",
		});
	}

	if (clippingCount > 0) {
		callouts.push({
			id: "integrity-clipping",
			kind: "clipping",
			title: "Digital clipping detected",
			detail: `${String(clippingCount)} samples reached >= 0.999 full scale`,
			severity: "bad",
			provenance: "measured",
		});
	}

	if (dcDetected) {
		callouts.push({
			id: "integrity-dc-offset",
			kind: "dc-offset",
			title: "DC offset detected",
			detail: `Mean signal offset measured at ${String(dcDbfs)} dBFS`,
			severity: "warn",
			provenance: "measured",
		});
	}

	if (monoWarning) {
		callouts.push({
			id: "integrity-mono-compat",
			kind: "mono-compatibility",
			title: "Mono-compatibility warning",
			detail: `L/R correlation is ${String(correlation)} (< 0); phase cancellation likely in mono`,
			severity: "bad",
			provenance: "derived",
		});
	}

	return {
		integratedLufs: { value: loudness.integrated, unit: "LUFS", provenance: "measured" },
		shortTermMaxLufs: { value: loudness.stMax, unit: "LUFS", provenance: "measured" },
		shortTermMinLufs: { value: loudness.stMin, unit: "LUFS", provenance: "measured" },
		loudnessRangeLu: { value: loudness.lra, unit: "LU", provenance: "derived" },
		...(refLufs !== undefined
			? { referenceIntegratedLufs: { value: refLufs, unit: "LUFS", provenance: "measured" as const } }
			: {}),
		...(loudnessDelta !== undefined
			? { loudnessDeltaDb: { value: loudnessDelta, unit: "dB", provenance: "derived" as const } }
			: {}),
		truePeakDbtp: { value: peakDb, unit: "dBTP", provenance: "estimate" },
		crestFactorDb: { value: crestDb, unit: "dB", provenance: "derived" },
		stereoCorrelation: { value: correlation, provenance: "measured" },
		stereoWidth: { value: stereoWidth, provenance: "derived" },
		monoCompatibilityWarning: { value: monoWarning, provenance: "derived" },
		clippingDetected: { value: clippingCount > 0, provenance: "measured" },
		clippingSampleCount: { value: clippingCount, unit: "samples", provenance: "measured" },
		dcOffsetDetected: { value: dcDetected, provenance: "measured" },
		dcOffsetDbfs: { value: dcDbfs, unit: "dBFS", provenance: "measured" },
		spectrumBands,
		callouts,
	};
}

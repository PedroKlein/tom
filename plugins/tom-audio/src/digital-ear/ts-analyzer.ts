import {
	type DigitalEarAnalysisResult,
	type DigitalEarCallout,
	type DigitalEarMetrics,
	type DigitalEarSpectrumBand,
	ISO_THIRD_OCTAVE_BANDS_HZ,
	type SpectrumBandKind,
} from "./types.ts";
import { readWavFile, type WavAudioData } from "./wav-pcm.ts";

const FFT_SIZE = 4096;
const CLIPPING_THRESHOLD = 0.999;
const DC_OFFSET_THRESHOLD = 0.005;
const FLOOR_DB = -120;
const NOISE_FLOOR_DB = -80;

interface BiquadCoeffs {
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

// ITU-R BS.1770-4 K-weighting biquad coefficients derived via bilinear transform
// matching pyloudnorm's DeMan/ITU-R BS.1770-4 filter design for any sample rate.
function computeKWeightingFilters(sampleRate: number): readonly [BiquadCoeffs, BiquadCoeffs] {
	// Stage 1: High-shelf pre-filter (+4 dB above ~1681.97 Hz)
	const f0Shelf = 1681.974450955533;
	const gDb = 3.999843853973347;
	const qShelf = 0.7071752369554196;
	const kShelf = Math.tan((Math.PI * f0Shelf) / sampleRate);
	const vh = 10 ** (gDb / 20);
	const vb = vh ** 0.4996667741545416;
	const a0Shelf = 1 + kShelf / qShelf + kShelf * kShelf;

	const shelf: BiquadCoeffs = {
		b0: (vh + (vb * kShelf) / qShelf + kShelf * kShelf) / a0Shelf,
		b1: (2 * (kShelf * kShelf - vh)) / a0Shelf,
		b2: (vh - (vb * kShelf) / qShelf + kShelf * kShelf) / a0Shelf,
		a1: (2 * (kShelf * kShelf - 1)) / a0Shelf,
		a2: (1 - kShelf / qShelf + kShelf * kShelf) / a0Shelf,
	};

	// Stage 2: Revised Low-frequency B-weighting (RLB) high-pass (~38.14 Hz)
	const f0Hp = 38.13547087602444;
	const qHp = 0.5003270373238773;
	const kHp = Math.tan((Math.PI * f0Hp) / sampleRate);
	const a0Hp = 1 + kHp / qHp + kHp * kHp;

	const highPass: BiquadCoeffs = {
		b0: 1 / a0Hp,
		b1: -2 / a0Hp,
		b2: 1 / a0Hp,
		a1: (2 * (kHp * kHp - 1)) / a0Hp,
		a2: (1 - kHp / qHp + kHp * kHp) / a0Hp,
	};

	return [shelf, highPass];
}

function applyBiquad(input: Float64Array, coeffs: BiquadCoeffs): Float64Array {
	const out = new Float64Array(input.length);
	let z1 = 0;
	let z2 = 0;

	for (let i = 0; i < input.length; i += 1) {
		const x = input[i] ?? 0;
		const y = coeffs.b0 * x + z1;
		z1 = coeffs.b1 * x - coeffs.a1 * y + z2;
		z2 = coeffs.b2 * x - coeffs.a2 * y;
		out[i] = y;
	}

	return out;
}

function computeLoudnessMetrics(wav: WavAudioData): {
	readonly integratedLufs: number;
	readonly shortTermMaxLufs: number;
	readonly shortTermMinLufs: number;
	readonly loudnessRangeLu: number;
} {
	const [shelf, highPass] = computeKWeightingFilters(wav.sampleRate);
	const weighted = wav.channelData.map((ch) => applyBiquad(applyBiquad(ch, shelf), highPass));
	const channelWeights = wav.channels >= 5 ? [1, 1, 1, 0, 1.41, 1.41] : Array.from({ length: wav.channels }, () => 1);

	const computeBlockEnergies = (blockSamples: number, hopSamples: number): number[] => {
		const energies: number[] = [];

		if (wav.frames === 0) {
			return energies;
		}

		const effectiveBlock = Math.min(blockSamples, wav.frames);
		const step = Math.max(1, hopSamples);

		for (let start = 0; start + effectiveBlock <= wav.frames; start += step) {
			let sumWeighted = 0;

			for (let ch = 0; ch < weighted.length; ch += 1) {
				const samples = weighted[ch];
				const weight = channelWeights[ch] ?? 1;

				if (samples === undefined || weight === 0) {
					continue;
				}

				let sq = 0;

				for (let i = start; i < start + effectiveBlock; i += 1) {
					const v = samples[i] ?? 0;
					sq += v * v;
				}

				sumWeighted += weight * (sq / effectiveBlock);
			}

			energies.push(sumWeighted);
		}

		return energies;
	};

	const hop100ms = Math.max(1, Math.round(wav.sampleRate * 0.1));
	const block400ms = Math.max(1, Math.round(wav.sampleRate * 0.4));
	const blockEnergies = computeBlockEnergies(block400ms, hop100ms);

	// Absolute gate (-70 LUFS)
	const absThreshold = 10 ** ((-70 + 0.691) / 10);
	const absGated = blockEnergies.filter((e) => e > absThreshold);
	let integratedLufs = FLOOR_DB;

	if (absGated.length > 0) {
		const meanAbs = absGated.reduce((acc, e) => acc + e, 0) / absGated.length;
		const relGateLufs = -0.691 + 10 * Math.log10(meanAbs) - 10;
		const relThreshold = 10 ** ((relGateLufs + 0.691) / 10);
		const relGated = absGated.filter((e) => e > relThreshold);

		if (relGated.length > 0) {
			const meanRel = relGated.reduce((acc, e) => acc + e, 0) / relGated.length;
			integratedLufs = -0.691 + 10 * Math.log10(meanRel);
		}
	}

	// Short-term (3s window, 100ms hop) + EBU Tech 3342 LRA
	const block3s = Math.max(1, Math.round(wav.sampleRate * 3.0));
	const stEnergies = computeBlockEnergies(block3s, hop100ms);
	const stGatedLufs = stEnergies.filter((e) => e > absThreshold).map((e) => -0.691 + 10 * Math.log10(e));

	if (stGatedLufs.length === 0) {
		return {
			integratedLufs: roundTo(integratedLufs, 2),
			shortTermMaxLufs: roundTo(integratedLufs, 2),
			shortTermMinLufs: roundTo(integratedLufs, 2),
			loudnessRangeLu: 0,
		};
	}

	let shortTermMaxLufs = -Infinity;
	let shortTermMinLufs = Infinity;

	for (const val of stGatedLufs) {
		if (val > shortTermMaxLufs) {
			shortTermMaxLufs = val;
		}

		if (val < shortTermMinLufs) {
			shortTermMinLufs = val;
		}
	}

	// EBU Tech 3342 relative gate (-20 LU below ungated short-term mean)
	const stAbsEnergies = stEnergies.filter((e) => e > absThreshold);
	const stMeanEnergy = stAbsEnergies.reduce((acc, e) => acc + e, 0) / stAbsEnergies.length;
	const lraRelGate = -0.691 + 10 * Math.log10(stMeanEnergy) - 20;
	const lraValues = stGatedLufs.filter((v) => v >= lraRelGate).sort((a, b) => a - b);

	let loudnessRangeLu = 0;

	if (lraValues.length >= 2) {
		const p10 = lraValues[Math.floor(0.1 * (lraValues.length - 1))] ?? 0;
		const p95 = lraValues[Math.floor(0.95 * (lraValues.length - 1))] ?? 0;
		loudnessRangeLu = Math.max(0, p95 - p10);
	}

	return {
		integratedLufs: roundTo(integratedLufs, 2),
		shortTermMaxLufs: roundTo(shortTermMaxLufs, 2),
		shortTermMinLufs: roundTo(shortTermMinLufs, 2),
		loudnessRangeLu: roundTo(loudnessRangeLu, 2),
	};
}

// 4x Catmull-Rom cubic interpolation for True Peak estimation
function computeTruePeakAndIntegrity(wav: WavAudioData): {
	readonly truePeakDbtp: number;
	readonly crestFactorDb: number;
	readonly clippingSampleCount: number;
	readonly dcOffsetLinear: number;
	readonly dcOffsetDbfs: number;
} {
	let maxTruePeak = 0;
	let maxSamplePeak = 0;
	let clippingSampleCount = 0;
	let sumAll = 0;
	let sumSqAll = 0;
	let totalSamples = 0;

	for (const ch of wav.channelData) {
		const n = ch.length;

		for (let i = 0; i < n; i += 1) {
			const s = ch[i] ?? 0;
			const absS = Math.abs(s);

			if (absS > maxSamplePeak) {
				maxSamplePeak = absS;
			}

			if (absS > maxTruePeak) {
				maxTruePeak = absS;
			}

			if (absS >= CLIPPING_THRESHOLD) {
				clippingSampleCount += 1;
			}

			sumAll += s;
			sumSqAll += s * s;
			totalSamples += 1;

			if (i >= 1 && i + 2 < n) {
				const p0 = ch[i - 1] ?? 0;
				const p1 = s;
				const p2 = ch[i + 1] ?? 0;
				const p3 = ch[i + 2] ?? 0;

				for (let k = 1; k <= 3; k += 1) {
					const t = k * 0.25;
					const t2 = t * t;
					const t3 = t2 * t;

					const interp =
						0.5 *
						(2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);

					const absInterp = Math.abs(interp);

					if (absInterp > maxTruePeak) {
						maxTruePeak = absInterp;
					}
				}
			}
		}
	}

	const rms = totalSamples > 0 ? Math.sqrt(sumSqAll / totalSamples) : 0;
	const dcOffsetLinear = totalSamples > 0 ? sumAll / totalSamples : 0;
	const truePeakDbtp = maxTruePeak > 1e-6 ? 20 * Math.log10(maxTruePeak) : FLOOR_DB;
	const samplePeakDbfs = maxSamplePeak > 1e-6 ? 20 * Math.log10(maxSamplePeak) : FLOOR_DB;
	const rmsDbfs = rms > 1e-6 ? 20 * Math.log10(rms) : FLOOR_DB;
	const crestFactorDb = rms > 1e-6 ? Math.max(0, samplePeakDbfs - rmsDbfs) : 0;
	const dcOffsetDbfs = Math.abs(dcOffsetLinear) > 1e-6 ? 20 * Math.log10(Math.abs(dcOffsetLinear)) : FLOOR_DB;

	return {
		truePeakDbtp: roundTo(truePeakDbtp, 2),
		crestFactorDb: roundTo(crestFactorDb, 2),
		clippingSampleCount,
		dcOffsetLinear,
		dcOffsetDbfs: roundTo(dcOffsetDbfs, 2),
	};
}

function computeStereoMetrics(wav: WavAudioData): {
	readonly correlation: number;
	readonly width: number;
	readonly monoWarning: boolean;
} {
	if (wav.channels < 2 || wav.frames === 0) {
		return { correlation: 1, width: 0, monoWarning: false };
	}

	const left = wav.channelData[0];
	const right = wav.channelData[1];

	if (left === undefined || right === undefined) {
		return { correlation: 1, width: 0, monoWarning: false };
	}

	let meanL = 0;
	let meanR = 0;

	for (let i = 0; i < wav.frames; i += 1) {
		meanL += left[i] ?? 0;
		meanR += right[i] ?? 0;
	}

	meanL /= wav.frames;
	meanR /= wav.frames;

	let cov = 0;
	let varL = 0;
	let varR = 0;

	for (let i = 0; i < wav.frames; i += 1) {
		const dl = (left[i] ?? 0) - meanL;
		const dr = (right[i] ?? 0) - meanR;
		cov += dl * dr;
		varL += dl * dl;
		varR += dr * dr;
	}

	const denom = Math.sqrt(varL * varR);
	const rawCorr = denom > 1e-12 ? cov / denom : 1;
	const correlation = Math.max(-1, Math.min(1, rawCorr));
	const width = Math.max(0, Math.min(1, (1 - correlation) / 2));

	return {
		correlation: roundTo(correlation, 3),
		width: roundTo(width, 3),
		monoWarning: correlation < 0,
	};
}

// In-place radix-2 Cooley-Tukey FFT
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
			const tmpR = real[i] ?? 0;
			const tmpI = imag[i] ?? 0;
			real[i] = real[j] ?? 0;
			imag[i] = imag[j] ?? 0;
			real[j] = tmpR;
			imag[j] = tmpI;
		}
	}

	for (let len = 2; len <= n; len <<= 1) {
		const half = len >> 1;
		const angleStep = (-2 * Math.PI) / len;
		const wStepR = Math.cos(angleStep);
		const wStepI = Math.sin(angleStep);

		for (let start = 0; start < n; start += len) {
			let wR = 1;
			let wI = 0;

			for (let k = 0; k < half; k += 1) {
				const uIdx = start + k;
				const vIdx = uIdx + half;
				const vR = real[vIdx] ?? 0;
				const vI = imag[vIdx] ?? 0;
				const tR = wR * vR - wI * vI;
				const tI = wR * vI + wI * vR;
				const uR = real[uIdx] ?? 0;
				const uI = imag[uIdx] ?? 0;
				real[uIdx] = uR + tR;
				imag[uIdx] = uI + tI;
				real[vIdx] = uR - tR;
				imag[vIdx] = uI - tI;
				const nextWR = wR * wStepR - wI * wStepI;
				wI = wR * wStepI + wI * wStepR;
				wR = nextWR;
			}
		}
	}
}

function computeThirdOctaveLevels(wav: WavAudioData): number[] {
	const mono = new Float64Array(wav.frames);

	for (let i = 0; i < wav.frames; i += 1) {
		let sum = 0;

		for (const ch of wav.channelData) {
			sum += ch[i] ?? 0;
		}

		mono[i] = sum / wav.channels;
	}

	const hann = new Float64Array(FFT_SIZE);
	let windowSum = 0;

	for (let i = 0; i < FFT_SIZE; i += 1) {
		const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
		hann[i] = w;
		windowSum += w;
	}

	const halfBins = FFT_SIZE / 2 + 1;
	const avgPower = new Float64Array(halfBins);
	const hop = FFT_SIZE / 2;
	const frameCount = Math.max(1, Math.floor((Math.max(mono.length, FFT_SIZE) - FFT_SIZE) / hop) + 1);
	const real = new Float64Array(FFT_SIZE);
	const imag = new Float64Array(FFT_SIZE);

	for (let frameIdx = 0; frameIdx < frameCount; frameIdx += 1) {
		const start = frameIdx * hop;
		real.fill(0);
		imag.fill(0);

		for (let i = 0; i < FFT_SIZE; i += 1) {
			const sample = start + i < mono.length ? (mono[start + i] ?? 0) : 0;
			real[i] = sample * (hann[i] ?? 0);
		}

		fftRadix2(real, imag);

		const scale = 2 / (windowSum * windowSum);

		for (let bin = 0; bin < halfBins; bin += 1) {
			const re = real[bin] ?? 0;
			const im = imag[bin] ?? 0;
			avgPower[bin] = (avgPower[bin] ?? 0) + (re * re + im * im) * scale;
		}
	}

	for (let bin = 0; bin < halfBins; bin += 1) {
		avgPower[bin] = (avgPower[bin] ?? 0) / frameCount;
	}

	const binHz = wav.sampleRate / FFT_SIZE;
	const factor = 2 ** (1 / 6);

	return ISO_THIRD_OCTAVE_BANDS_HZ.map((centerHz) => {
		const lowHz = centerHz / factor;
		const highHz = centerHz * factor;
		const startBin = Math.max(1, Math.floor(lowHz / binHz));
		const endBin = Math.min(halfBins - 1, Math.ceil(highHz / binHz));

		if (startBin > endBin) {
			return FLOOR_DB;
		}

		let bandPower = 0;

		for (let bin = startBin; bin <= endBin; bin += 1) {
			bandPower += avgPower[bin] ?? 0;
		}

		if (bandPower <= 1e-12) {
			return FLOOR_DB;
		}

		return roundTo(Math.max(FLOOR_DB, 10 * Math.log10(bandPower)), 2);
	});
}

function formatFreqLabel(hz: number): string {
	return hz >= 1000 ? `${String(roundTo(hz / 1000, 1))} kHz` : `${String(hz)} Hz`;
}

export function buildSpectrumBandsAndCallouts(params: {
	readonly bounceLevelsDb: readonly number[];
	readonly referenceLevelsDb?: readonly number[];
	readonly loudnessOffsetDb?: number;
	readonly clippingSampleCount: number;
	readonly dcOffsetDetected: boolean;
	readonly dcOffsetDbfs: number;
	readonly stereoCorrelation: number;
}): {
	readonly spectrumBands: readonly DigitalEarSpectrumBand[];
	readonly callouts: readonly DigitalEarCallout[];
} {
	const {
		bounceLevelsDb,
		referenceLevelsDb,
		loudnessOffsetDb = 0,
		clippingSampleCount,
		dcOffsetDetected,
		dcOffsetDbfs,
		stereoCorrelation,
	} = params;

	const bands: DigitalEarSpectrumBand[] = [];
	const callouts: DigitalEarCallout[] = [];

	for (let i = 0; i < ISO_THIRD_OCTAVE_BANDS_HZ.length; i += 1) {
		const frequencyHz = ISO_THIRD_OCTAVE_BANDS_HZ[i] ?? 1000;
		const levelDb = roundTo(bounceLevelsDb[i] ?? FLOOR_DB, 2);
		let referenceLevelDb: number | undefined;
		let deltaDb: number | undefined;
		let kind: SpectrumBandKind = "neutral";

		if (referenceLevelsDb?.[i] !== undefined) {
			const rawRef = referenceLevelsDb[i] ?? FLOOR_DB;
			referenceLevelDb = rawRef <= FLOOR_DB + 1 ? FLOOR_DB : roundTo(rawRef + loudnessOffsetDb, 2);
			deltaDb = roundTo(levelDb - referenceLevelDb, 2);

			if (deltaDb >= 2.5 && levelDb > NOISE_FLOOR_DB) {
				kind = "resonance";
			} else if (deltaDb <= -2.5 && referenceLevelDb > NOISE_FLOOR_DB) {
				kind = "dip";
			}
		} else {
			const neighbors: number[] = [];

			for (let offset = -3; offset <= 3; offset += 1) {
				if (offset === 0) {
					continue;
				}

				const neighbor = bounceLevelsDb[i + offset];

				if (neighbor !== undefined && neighbor > NOISE_FLOOR_DB) {
					neighbors.push(neighbor);
				}
			}

			if (neighbors.length >= 2) {
				const sorted = [...neighbors].sort((a, b) => a - b);
				const median = sorted[Math.floor(sorted.length / 2)] ?? FLOOR_DB;
				const localDelta = roundTo(levelDb - median, 2);

				if (localDelta >= 3.0 && levelDb > NOISE_FLOOR_DB) {
					kind = "resonance";
					deltaDb = localDelta;
				} else if (localDelta <= -3.0 && median > NOISE_FLOOR_DB) {
					kind = "dip";
					deltaDb = localDelta;
				}
			}
		}

		bands.push({
			frequencyHz,
			levelDb,
			...(referenceLevelDb !== undefined ? { referenceLevelDb } : {}),
			...(deltaDb !== undefined ? { deltaDb } : {}),
			kind,
			provenance: "measured",
		});
	}

	const flaggedBands = bands
		.filter((band) => band.kind !== "neutral" && band.deltaDb !== undefined)
		.sort((a, b) => Math.abs(b.deltaDb ?? 0) - Math.abs(a.deltaDb ?? 0))
		.slice(0, 6);

	for (const band of flaggedBands) {
		const delta = band.deltaDb ?? 0;
		const sign = delta >= 0 ? "+" : "";
		const freqText = formatFreqLabel(band.frequencyHz);

		callouts.push({
			id: `band-${String(band.frequencyHz)}-${band.kind}`,
			kind: band.kind === "resonance" ? "resonance" : "dip",
			frequencyHz: band.frequencyHz,
			title: band.kind === "resonance" ? `${freqText} · Spectral prominence` : `${freqText} · Spectral dip`,
			detail:
				band.referenceLevelDb !== undefined
					? `Measured ${sign}${String(delta)} dB vs. LUFS-matched reference`
					: `Measured ${sign}${String(delta)} dB vs. neighboring 1/3-octave bands`,
			deltaDb: delta,
			severity: Math.abs(delta) >= 5 ? "bad" : "warn",
			provenance: "derived",
		});
	}

	if (clippingSampleCount > 0) {
		callouts.push({
			id: "integrity-clipping",
			kind: "clipping",
			title: "Digital clipping detected",
			detail: `${String(clippingSampleCount)} samples reached >= 0.999 full scale`,
			severity: "bad",
			provenance: "measured",
		});
	}

	if (dcOffsetDetected) {
		callouts.push({
			id: "integrity-dc-offset",
			kind: "dc-offset",
			title: "DC offset detected",
			detail: `Mean signal offset measured at ${String(dcOffsetDbfs)} dBFS`,
			severity: "warn",
			provenance: "measured",
		});
	}

	if (stereoCorrelation < 0) {
		callouts.push({
			id: "integrity-mono-compat",
			kind: "mono-compatibility",
			title: "Mono-compatibility warning",
			detail: `L/R correlation is ${String(stereoCorrelation)} (< 0); phase cancellation likely in mono`,
			severity: "bad",
			provenance: "derived",
		});
	}

	return { spectrumBands: bands, callouts };
}

export async function analyzeMixPureTs(options: {
	readonly bouncePath: string;
	readonly referencePath?: string;
}): Promise<DigitalEarAnalysisResult> {
	const bounceWav = await readWavFile(options.bouncePath);
	const bounceLoudness = computeLoudnessMetrics(bounceWav);
	const integrity = computeTruePeakAndIntegrity(bounceWav);
	const stereo = computeStereoMetrics(bounceWav);
	const bounceLevelsDb = computeThirdOctaveLevels(bounceWav);

	let referenceIntegratedLufs: number | undefined;
	let loudnessDeltaDb: number | undefined;
	let referenceLevelsDb: number[] | undefined;

	if (options.referencePath !== undefined) {
		const refWav = await readWavFile(options.referencePath);
		const refLoudness = computeLoudnessMetrics(refWav);
		referenceIntegratedLufs = refLoudness.integratedLufs;
		loudnessDeltaDb = roundTo(bounceLoudness.integratedLufs - refLoudness.integratedLufs, 2);
		referenceLevelsDb = computeThirdOctaveLevels(refWav);
	}

	const dcOffsetDetected = Math.abs(integrity.dcOffsetLinear) >= DC_OFFSET_THRESHOLD;

	const { spectrumBands, callouts } = buildSpectrumBandsAndCallouts({
		bounceLevelsDb,
		...(referenceLevelsDb !== undefined ? { referenceLevelsDb } : {}),
		...(loudnessDeltaDb !== undefined ? { loudnessOffsetDb: loudnessDeltaDb } : {}),
		clippingSampleCount: integrity.clippingSampleCount,
		dcOffsetDetected,
		dcOffsetDbfs: integrity.dcOffsetDbfs,
		stereoCorrelation: stereo.correlation,
	});

	const metrics: DigitalEarMetrics = {
		integratedLufs: {
			value: bounceLoudness.integratedLufs,
			unit: "LUFS",
			provenance: "measured",
		},
		shortTermMaxLufs: {
			value: bounceLoudness.shortTermMaxLufs,
			unit: "LUFS",
			provenance: "measured",
		},
		shortTermMinLufs: {
			value: bounceLoudness.shortTermMinLufs,
			unit: "LUFS",
			provenance: "measured",
		},
		loudnessRangeLu: {
			value: bounceLoudness.loudnessRangeLu,
			unit: "LU",
			provenance: "derived",
		},
		...(referenceIntegratedLufs !== undefined
			? {
					referenceIntegratedLufs: {
						value: referenceIntegratedLufs,
						unit: "LUFS",
						provenance: "measured" as const,
					},
				}
			: {}),
		...(loudnessDeltaDb !== undefined
			? {
					loudnessDeltaDb: {
						value: loudnessDeltaDb,
						unit: "dB",
						provenance: "derived" as const,
					},
				}
			: {}),
		truePeakDbtp: {
			value: integrity.truePeakDbtp,
			unit: "dBTP",
			provenance: "estimate",
		},
		crestFactorDb: {
			value: integrity.crestFactorDb,
			unit: "dB",
			provenance: "derived",
		},
		stereoCorrelation: {
			value: stereo.correlation,
			provenance: "measured",
		},
		stereoWidth: {
			value: stereo.width,
			provenance: "derived",
		},
		monoCompatibilityWarning: {
			value: stereo.monoWarning,
			provenance: "derived",
		},
		clippingDetected: {
			value: integrity.clippingSampleCount > 0,
			provenance: "measured",
		},
		clippingSampleCount: {
			value: integrity.clippingSampleCount,
			unit: "samples",
			provenance: "measured",
		},
		dcOffsetDetected: {
			value: dcOffsetDetected,
			provenance: "measured",
		},
		dcOffsetDbfs: {
			value: integrity.dcOffsetDbfs,
			unit: "dBFS",
			provenance: "measured",
		},
		spectrumBands,
		callouts,
	};

	return {
		bouncePath: options.bouncePath,
		...(options.referencePath !== undefined ? { referencePath: options.referencePath } : {}),
		engine: "ts-fallback",
		sampleRateHz: bounceWav.sampleRate,
		channels: bounceWav.channels,
		durationSec: roundTo(bounceWav.frames / bounceWav.sampleRate, 3),
		fftSize: FFT_SIZE,
		metrics,
		analyzedAt: new Date().toISOString(),
	};
}

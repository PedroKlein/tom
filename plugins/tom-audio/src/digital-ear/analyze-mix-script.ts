export const ANALYZE_MIX_PYTHON_SCRIPT = `
"""Digital Ear measured-only DSP analyzer (librosa + pyloudnorm + soundfile + numpy)."""

import argparse
import json
import math
import sys
from typing import Any

import librosa
import numpy as np
import pyloudnorm as pyln
import soundfile as sf
from scipy.signal import resample_poly

ISO_THIRD_OCTAVE_BANDS_HZ = [
    20.0, 25.0, 31.5, 40.0, 50.0, 63.0, 80.0, 100.0, 125.0, 160.0,
    200.0, 250.0, 315.0, 400.0, 500.0, 630.0, 800.0, 1000.0, 1250.0,
    1600.0, 2000.0, 2500.0, 3150.0, 4000.0, 5000.0, 6300.0, 8000.0,
    10000.0, 12500.0, 16000.0, 20000.0,
]

FFT_SIZE = 4096
HOP_LENGTH = 2048
CLIPPING_THRESHOLD = 0.999
DC_OFFSET_THRESHOLD = 0.005
FLOOR_DB = -120.0


def load_audio(path: str) -> tuple[np.ndarray, int]:
    try:
        data, sr = sf.read(path, dtype="float64", always_2d=True)
        return data, int(sr)
    except Exception:
        y, sr = librosa.load(path, sr=None, mono=False)
        if y.ndim == 1:
            data = y[:, np.newaxis].astype(np.float64)
        else:
            data = y.T.astype(np.float64)
        return data, int(sr)


def safe_lufs(val: float) -> float:
    if not math.isfinite(val) or val < FLOOR_DB:
        return FLOOR_DB
    return round(float(val), 2)


def measure_loudness(data: np.ndarray, sr: int) -> dict[str, float]:
    meter = pyln.Meter(sr)
    n_frames = data.shape[0]
    min_block = max(1, int(round(sr * 0.4)))

    if n_frames < min_block:
        padded = np.pad(data, ((0, min_block - n_frames), (0, 0)), mode="constant")
        integrated = safe_lufs(float(meter.integrated_loudness(padded)))
        return {
            "integratedLufs": integrated,
            "shortTermMaxLufs": integrated,
            "shortTermMinLufs": integrated,
            "loudnessRangeLu": 0.0,
        }

    integrated = safe_lufs(float(meter.integrated_loudness(data)))

    # 3-second sliding window (100 ms hop) for short-term LUFS & EBU Tech 3342 LRA
    win_samples = int(round(sr * 3.0))
    hop_samples = max(1, int(round(sr * 0.1)))

    if n_frames < win_samples:
        st_values = [integrated] if integrated > -70.0 else []
    else:
        st_meter = pyln.Meter(sr, block_size=min(3.0, n_frames / sr))
        st_values = []
        for start in range(0, n_frames - win_samples + 1, hop_samples):
            chunk = data[start : start + win_samples]
            val = float(st_meter.integrated_loudness(chunk))
            if math.isfinite(val) and val > -70.0:
                st_values.append(val)

    if not st_values:
        return {
            "integratedLufs": integrated,
            "shortTermMaxLufs": integrated,
            "shortTermMinLufs": integrated,
            "loudnessRangeLu": 0.0,
        }

    st_arr = np.array(st_values, dtype=np.float64)
    st_max = safe_lufs(float(np.max(st_arr)))
    st_min = safe_lufs(float(np.min(st_arr)))

    energies = np.power(10.0, (st_arr + 0.691) / 10.0)
    mean_lufs = -0.691 + 10.0 * math.log10(float(np.mean(energies)))
    gated = st_arr[st_arr >= (mean_lufs - 20.0)]
    if gated.size >= 2:
        p10, p95 = np.percentile(gated, [10, 95])
        lra = max(0.0, float(p95 - p10))
    else:
        lra = 0.0

    return {
        "integratedLufs": integrated,
        "shortTermMaxLufs": st_max,
        "shortTermMinLufs": st_min,
        "loudnessRangeLu": round(lra, 2),
    }


def measure_true_peak_and_integrity(data: np.ndarray) -> dict[str, Any]:
    oversampled = resample_poly(data, 4, 1, axis=0)
    max_tp = float(np.max(np.abs(oversampled))) if oversampled.size > 0 else 0.0
    max_sp = float(np.max(np.abs(data))) if data.size > 0 else 0.0
    rms = float(np.sqrt(np.mean(np.square(data)))) if data.size > 0 else 0.0
    dc_linear = float(np.mean(data)) if data.size > 0 else 0.0
    clipping_count = int(np.sum(np.abs(data) >= CLIPPING_THRESHOLD))

    tp_db = 20.0 * math.log10(max_tp) if max_tp > 1e-6 else FLOOR_DB
    sp_db = 20.0 * math.log10(max_sp) if max_sp > 1e-6 else FLOOR_DB
    rms_db = 20.0 * math.log10(rms) if rms > 1e-6 else FLOOR_DB
    crest_db = max(0.0, sp_db - rms_db) if rms > 1e-6 else 0.0
    dc_db = 20.0 * math.log10(abs(dc_linear)) if abs(dc_linear) > 1e-6 else FLOOR_DB

    return {
        "truePeakDbtp": round(tp_db, 2),
        "crestFactorDb": round(crest_db, 2),
        "clippingSampleCount": clipping_count,
        "dcOffsetDetected": abs(dc_linear) >= DC_OFFSET_THRESHOLD,
        "dcOffsetDbfs": round(dc_db, 2),
    }


def measure_stereo(data: np.ndarray) -> dict[str, Any]:
    if data.shape[1] < 2 or data.shape[0] == 0:
        return {"correlation": 1.0, "width": 0.0, "monoWarning": False}

    left = data[:, 0] - float(np.mean(data[:, 0]))
    right = data[:, 1] - float(np.mean(data[:, 1]))
    denom = float(np.sqrt(np.sum(left * left) * np.sum(right * right)))
    raw_corr = float(np.sum(left * right) / denom) if denom > 1e-12 else 1.0
    corr = max(-1.0, min(1.0, raw_corr))
    width = max(0.0, min(1.0, (1.0 - corr) / 2.0))
    return {
        "correlation": round(corr, 3),
        "width": round(width, 3),
        "monoWarning": corr < 0.0,
    }


def measure_third_octave_levels(data: np.ndarray, sr: int) -> list[float]:
    mono = np.mean(data, axis=1)
    if mono.size < FFT_SIZE:
        mono = np.pad(mono, (0, FFT_SIZE - mono.size), mode="constant")

    win = np.hanning(FFT_SIZE)
    win_sum = float(np.sum(win))
    stft = librosa.stft(mono, n_fft=FFT_SIZE, hop_length=HOP_LENGTH, window="hann", center=False)
    power = np.mean(np.abs(stft) ** 2, axis=1) * (2.0 / (win_sum * win_sum))
    freqs = librosa.fft_frequencies(sr=sr, n_fft=FFT_SIZE)

    factor = 2.0 ** (1.0 / 6.0)
    levels: list[float] = []
    for center_hz in ISO_THIRD_OCTAVE_BANDS_HZ:
        low_hz = center_hz / factor
        high_hz = center_hz * factor
        mask = (freqs >= low_hz) & (freqs <= high_hz)
        if not np.any(mask):
            levels.append(FLOOR_DB)
            continue
        band_power = float(np.sum(power[mask]))
        if band_power <= 1e-12:
            levels.append(FLOOR_DB)
        else:
            levels.append(round(max(FLOOR_DB, 10.0 * math.log10(band_power)), 2))
    return levels


def main() -> int:
    parser = argparse.ArgumentParser(description="Digital Ear measured-only mix analyzer")
    parser.add_argument("--bounce", required=True, help="Path to bounce audio file")
    parser.add_argument("--reference", required=False, default=None, help="Optional reference track path")
    args = parser.parse_args()

    bounce_data, bounce_sr = load_audio(args.bounce)
    loudness = measure_loudness(bounce_data, bounce_sr)
    integrity = measure_true_peak_and_integrity(bounce_data)
    stereo = measure_stereo(bounce_data)
    bounce_levels = measure_third_octave_levels(bounce_data, bounce_sr)

    ref_loudness_val: float | None = None
    ref_levels: list[float] | None = None
    if args.reference:
        ref_data, ref_sr = load_audio(args.reference)
        ref_loudness = measure_loudness(ref_data, ref_sr)
        ref_loudness_val = ref_loudness["integratedLufs"]
        ref_levels = measure_third_octave_levels(ref_data, ref_sr)

    payload = {
        "sampleRateHz": bounce_sr,
        "channels": int(bounce_data.shape[1]),
        "durationSec": round(float(bounce_data.shape[0]) / float(bounce_sr), 3),
        "fftSize": FFT_SIZE,
        "loudness": loudness,
        "integrity": integrity,
        "stereo": stereo,
        "bounceLevelsDb": bounce_levels,
        "referenceIntegratedLufs": ref_loudness_val,
        "referenceLevelsDb": ref_levels,
    }
    sys.stdout.write(json.dumps(payload))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`;

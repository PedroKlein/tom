# Aligns a reference tab (notes with onset in quarter beats) to a recording with chroma DTW, then refines onsets.
# usage: align.py ref_notes.json audio.wav out.json
import json, sys
import numpy as np, librosa

SR, HOP = 22050, 256
import os
FEAT = os.environ.get("FEAT", "chroma")
SUBSEQ = os.environ.get("SUBSEQ") == "1"
OW = float(os.environ.get("OW", "0.5"))
ref = json.load(open(sys.argv[1]))
y, _ = librosa.load(sys.argv[2], sr=SR, mono=True)
NOMINAL_BPM = float(sys.argv[4]) if len(sys.argv) > 4 else 152.0
spq = 60.0 / NOMINAL_BPM

def synth(notes):
    end = max(n["q"] for n in notes) * spq + 3
    out = np.zeros(int(end * SR))
    t = np.arange(int(2.0 * SR)) / SR
    for n in notes:
        f0 = 440 * 2 ** ((n["pitch"] - 69) / 12)
        tone = sum((0.6 ** k) * np.sin(2 * np.pi * f0 * (k + 1) * t) for k in range(6)) * np.exp(-t * 3)
        i = int(n["q"] * spq * SR)
        out[i:i + tone.size] += tone[: out.size - i]
    return out / np.abs(out).max()

def feats(x):
    if FEAT == "chroma":
        c = librosa.feature.chroma_cqt(y=x, sr=SR, hop_length=HOP)
    else:
        c = librosa.amplitude_to_db(np.abs(librosa.cqt(x, sr=SR, hop_length=HOP, fmin=librosa.note_to_hz("E2"), n_bins=60)), ref=np.max)
        c = np.maximum(c, -60) + 60
        c = c / (np.linalg.norm(c, axis=0, keepdims=True) + 1e-9)
    o = librosa.onset.onset_strength(y=x, sr=SR, hop_length=HOP)
    o = o / (o.max() + 1e-9)
    n = min(c.shape[1], o.size)
    return np.vstack([c[:, :n], OW * o[None, :n]]) + 1e-4

def music_span(x, frame=SR // 2, run=4):
    r = librosa.amplitude_to_db(librosa.feature.rms(y=x, frame_length=frame, hop_length=frame)[0])
    on = r > np.median(r) - 15
    runs = [i for i in range(on.size - run) if on[i:i + run].all()]
    return runs[0] * frame, min(x.size, (runs[-1] + run) * frame)

a0, a1 = music_span(y) if os.environ.get("TRIM", "1") == "1" else (0, y.size)
OFF = a0 / SR
s = synth(ref)
A, B = feats(s), feats(y[a0:a1])
D, wp = librosa.sequence.dtw(X=A, Y=B, metric="cosine", subseq=SUBSEQ)
wp = wp[::-1]
ts = wp[:, 0] * HOP / SR
ta = wp[:, 1] * HOP / SR + OFF
# monotone map synth time -> audio time
us, idx = np.unique(ts, return_index=True)
ua = np.array([ta[wp[:, 0] == k].mean() for k in np.unique(wp[:, 0])])
def q2t(q):
    return float(np.interp(q * spq, us, ua))

onsets = librosa.onset.onset_detect(y=y, sr=SR, hop_length=HOP, units="time", backtrack=False)
for n in ref:
    t = q2t(n["q"])
    n["t_dtw"] = round(t, 4)
    k = np.argmin(np.abs(onsets - t)) if onsets.size else None
    n["t"] = round(float(onsets[k]), 4) if k is not None and abs(onsets[k] - t) < 0.07 else round(t, 4)
    n["snapped"] = bool(k is not None and abs(onsets[k] - t) < 0.07)

qs = sorted({n["q"] for n in ref})
err = [min(abs(onsets - q2t(q))) for q in qs]
beats = [q2t(q) for q in np.arange(0, 289)]
json.dump({"notes": ref, "quarterTimes": beats, "audioOnsets": onsets.tolist(),
           "dtwOnsetErrMs": {"median": float(np.median(err) * 1000), "p90": float(np.percentile(err, 90) * 1000),
                              "within50": float(np.mean(np.array(err) < 0.05)), "within100": float(np.mean(np.array(err) < 0.1))}},
          open(sys.argv[3], "w"))
print(json.dumps({"median": np.median(err) * 1000, "p90": np.percentile(err, 90) * 1000, "w50": np.mean(np.array(err) < 0.05), "start": beats[0], "end": beats[-1]}))

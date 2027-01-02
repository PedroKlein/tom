export const ALIGN_PYTHON_SCRIPT = `
import json, sys
import numpy as np
import librosa

spec = json.loads(sys.argv[1])
SR = 22050
spq = 60 / spec["bpm"]
notes = spec["notes"]
y, _ = librosa.load(spec["audioPath"], sr=SR, mono=True)
span = spec.get("musicSpan")
LEAD = .3
if span:
    a0 = max(0, int((span["startSec"] - LEAD) * SR))
    a1 = min(y.size, int((span["endSec"] + LEAD) * SR))
else:
    frame = SR // 10
    rms = librosa.feature.rms(y=y, frame_length=frame, hop_length=frame)[0]
    db = librosa.amplitude_to_db(rms)
    loud = db > np.percentile(db, 90) - 20
    runs = [i for i in range(max(0, loud.size - 19)) if loud[i:i + 20].mean() >= .9]
    a0 = max(0, int((runs[0] * .1 - LEAD) * SR)) if runs else 0
    a1 = min(y.size, int(((runs[-1] + 20) * .1 + LEAD) * SR)) if runs else y.size
if a0 >= a1 or np.max(np.abs(y[a0:a1])) < 1e-7:
    raise ValueError("No audible music in the alignment span")
print("align: loaded %.1f seconds of audio" % ((a1-a0)/SR), file=sys.stderr, flush=True)

# The recording's span keeps a lead of silence before the first note; the rendering gets the same lead, so DTW's fixed
# start does not pin quarter 0 to the span's first frame.
lead = int(LEAD * SR)
end = spec["endQuarter"] * spq
s = np.zeros(lead + int((end + LEAD) * SR))
t = np.arange(int(2 * SR)) / SR
for note in notes:
    f0 = 440 * 2 ** ((note["pitch"] - 69) / 12)
    tone = sum(.6 ** k * np.sin(2 * np.pi * f0 * (k + 1) * t) for k in range(6)) * np.exp(-t * 3)
    i = lead + int(note["q"] * spq * SR)
    length = min(tone.size, s.size - i)
    s[i:i+length] += tone[:length]
s /= np.max(np.abs(s))
# Limit the quadratic DTW matrix for full-length scores, without clipping the recording.
HOP = max(256, int(np.ceil(max(s.size, a1-a0) / 8191)))
def features(x):
    c = librosa.amplitude_to_db(np.abs(librosa.cqt(x, sr=SR, hop_length=HOP, fmin=librosa.note_to_hz("E2"), n_bins=60)), ref=np.max)
    c = np.maximum(c, -60) + 60
    c = c / (np.linalg.norm(c, axis=0, keepdims=True) + 1e-9)
    onset = librosa.onset.onset_strength(y=x, sr=SR, hop_length=HOP)
    onset /= onset.max() + 1e-9
    n = min(c.shape[1], onset.size)
    return np.vstack([c[:, :n], .5 * onset[None, :n]]) + 1e-4
A, B = features(s), features(y[a0:a1])
print("align: DTW %d x %d frames" % (A.shape[1], B.shape[1]), file=sys.stderr, flush=True)
_, wp = librosa.sequence.dtw(X=A, Y=B, metric="cosine")
wp = wp[::-1]
frames = np.unique(wp[:, 0])
us = frames * HOP / SR - LEAD
ua = np.array([wp[wp[:, 0] == k, 1].mean() * HOP / SR + a0 / SR for k in frames])
def q2t(q):
    return float(np.interp(q * spq, us, ua))
onsets = librosa.onset.onset_detect(y=y[a0:a1], sr=SR, hop_length=256, units="time") + a0 / SR
if not onsets.size:
    raise ValueError("No audio onsets detected for alignment")
qs = sorted(set(n["q"] for n in notes))
errors = np.array([np.min(np.abs(onsets - q2t(q))) for q in qs])
quarters = sorted(set([float(q) for q in range(int(np.ceil(spec["endQuarter"])))] + qs + [spec["endQuarter"]]))
times = []
for q in quarters:
    mapped = q2t(q)
    nearest = onsets[np.argmin(np.abs(onsets-mapped))]
    times.append(float(nearest) if q in qs and abs(nearest-mapped) < .07 else mapped)
times = np.maximum.accumulate(times)
print("align: finished %d quarter anchors" % len(quarters), file=sys.stderr, flush=True)
print(json.dumps({"engine": "librosa 0.11.0 CQT DTW", "quarterTimes": [{"quarter": q, "timeSec": round(float(t), 4)} for q, t in zip(quarters, times)], "onsetErrorMs": {"median": float(np.median(errors)*1000), "p90": float(np.percentile(errors,90)*1000), "within50": float(np.mean(errors < .05)), "within100": float(np.mean(errors < .1))}}))
`;

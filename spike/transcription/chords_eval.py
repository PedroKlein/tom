# Baseline chord chart: major/minor templates on beat-synchronous chroma of an audio file, scored against the tab's chord names.
# usage: chords_eval.py ref_aligned.json blind_notes.json audio.wav beats.json
import json, re, sys
import numpy as np, librosa, mir_eval
ref = json.load(open(sys.argv[1])); q = np.array(ref["quarterTimes"])
tab = json.load(open(sys.argv[2]))
def harte(name):
    m = re.fullmatch(r"([A-G][#b]?)(m)?(7|6|sus4)?\d?", name)
    root, minor, ext = m[1], m[2], m[3]
    qual = {(None, None): "maj", ("m", None): "min", ("m", "7"): "min7", ("m", "6"): "min6", (None, "sus4"): "sus4", (None, "7"): "7"}[(minor, ext)]
    return f"{root}:{qual}"
marks = sorted({(n["q"], n["chord"]) for n in tab if n["chord"]})
starts = [float(np.interp(m[0], np.arange(q.size), q)) for m in marks]
ends = starts[1:] + [float(q[-1])]
ref_iv, ref_lab = np.array(list(zip(starts, ends))), [harte(m[1]) for m in marks]
y, sr = librosa.load(sys.argv[3], sr=22050, mono=True)
beats = np.array(json.load(open(sys.argv[4]))["beats"])
frames = librosa.time_to_frames(beats, sr=sr, hop_length=512)
chroma = librosa.util.sync(librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=512), frames, aggregate=np.median)
names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
temps, labs = [], []
for r in range(12):
    for qual, iv in (("maj", (0, 4, 7)), ("min", (0, 3, 7))):
        t = np.zeros(12); t[[(r + i) % 12 for i in iv]] = 1; temps.append(t / np.linalg.norm(t)); labs.append(f"{names[r]}:{qual}")
T = np.array(temps)
# two-beat windows smooth single-beat noise
sm = np.maximum(chroma, 0); sm = (sm[:, :-1] + sm[:, 1:]) / 2 if sm.shape[1] > 1 else sm
est = [labs[int(np.argmax(T @ (c / (np.linalg.norm(c) + 1e-9))))] for c in sm.T]
bt = list(beats) + [beats[-1] + 0.4]
est_iv = np.array([[bt[i], bt[i + 1]] for i in range(len(est))])
ri, rl = mir_eval.util.adjust_intervals(ref_iv, ref_lab, t_min=0, t_max=float(q[-1]), start_label="N", end_label="N")
ei, el = mir_eval.util.adjust_intervals(est_iv, est, t_min=0, t_max=float(q[-1]), start_label="N", end_label="N")
iv, rl2, el2 = mir_eval.util.merge_labeled_intervals(ri, rl, ei, el)
dur = mir_eval.util.intervals_to_durations(iv)
print({"chords in tab": len(ref_lab), "root": round(mir_eval.chord.weighted_accuracy(mir_eval.chord.root(rl2, el2), dur), 3),
       "majmin": round(mir_eval.chord.weighted_accuracy(mir_eval.chord.majmin(rl2, el2), dur), 3)})

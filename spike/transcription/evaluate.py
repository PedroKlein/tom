# Scores transcriptions against an aligned reference. usage: evaluate.py ref_aligned.json song.json fix.json tom_bp.json [extra.json ...]
import json, re, sys
import numpy as np, mir_eval

ref = json.load(open(sys.argv[1]))
song = json.load(open(sys.argv[2]))
fix = json.load(open(sys.argv[3]))
STD = {1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40}
NAMES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}

def pitch(tok):
    m = re.fullmatch(r"([A-G])(#|b)?(-?\d)", tok)
    if m:
        return 12 * (int(m[3]) + 1) + NAMES[m[1]] + {"#": 1, "b": -1}.get(m[2], 0)
    f, s = tok.split(".")
    return STD[int(s)] + int(f)

def alphatex_notes(text, sync):
    bars = [b for b in text.split("\n", 1)[1].split("|")]
    t_of = {p["bar"]: p["timeSec"] for p in sync}
    out = []
    for i, bar in enumerate(bars, start=1):
        if i not in t_of:
            continue
        t0, t1 = t_of[i], t_of.get(i + 1, t_of[i] + 3.2)
        pos = 0.0
        for m in re.finditer(r"(\([^)]*\)|\d+\.\d+|r|[A-G][#b]?-?\d)\.(\d+)(\{[^}]*\})?", bar):
            body, dur, dot = m[1], int(m[2]), m[3]
            q = 4 / dur * (1.5 if dot and "d" in dot else 1)
            if body != "r":
                for tok in body.strip("()").split():
                    out.append((t0 + pos / 4 * (t1 - t0), pitch(tok)))
            pos += q
    return out

def score(est, ref_notes, tol=0.05, pc=False):
    if not est:
        return 0, 0, 0
    rp = np.array([n[1] for n in ref_notes], float); ep = np.array([e[1] for e in est], float)
    if pc:
        rp, ep = 60 + rp % 12, 60 + ep % 12
    ri = np.array([[n[0], n[0] + 0.1] for n in ref_notes]); ei = np.array([[e[0], e[0] + 0.1] for e in est])
    p, r, f, _ = mir_eval.transcription.precision_recall_f1_overlap(ri, mir_eval.util.midi_to_hz(rp), ei, mir_eval.util.midi_to_hz(ep), onset_tolerance=tol, offset_ratio=None)
    return round(p, 3), round(r, 3), round(f, 3)

lo = min(n["t"] for n in ref["notes"]) - 0.1
hi = max(n["t"] for n in ref["notes"]) + 0.5
R = sorted({(round(n["t"], 3), n["pitch"]) for n in ref["notes"]})
old = "\n".join(l["text"] for l in fix["lines"] if l["op"] == "remove")
new = "\n".join(l["text"] for l in fix["lines"] if l["op"] == "add")
systems = {"tom score (auto)": alphatex_notes(old, song["score"]["syncPoints"]),
           "tom score (after Coach fix)": alphatex_notes(new, song["score"]["syncPoints"])}
for path in sys.argv[4:]:
    d = json.load(open(path))
    systems[d.get("label", path)] = [(n[0], n[2]) for n in d["notes"]]
rows = {}
for name, notes in systems.items():
    est = sorted({(round(t, 3), p) for t, p in notes if lo <= t <= hi})
    rows[name] = {"n": len(est), "F1@50ms": score(est, R), "F1@100ms": score(est, R, 0.1), "pitchclass F1@50ms": score(est, R, pc=True)}
print("ref notes", len(R))
for k, v in rows.items():
    print(f"{k:55s} n={v['n']:5d}  P/R/F@50={v['F1@50ms']}  F@100={v['F1@100ms'][2]}  pcF@50={v['pitchclass F1@50ms'][2]}")

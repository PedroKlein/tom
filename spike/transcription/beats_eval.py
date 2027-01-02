# Compares beat grids with the reference's quarter and bar times. usage: beats_eval.py ref_aligned.json name=beats.json ...
import json, sys
import numpy as np, mir_eval
ref = json.load(open(sys.argv[1]))
q = np.array(ref["quarterTimes"][:289])
ref_beats, ref_bars = q, q[::4]
for spec in sys.argv[2:]:
    name, path = spec.split("=", 1)
    d = json.load(open(path))
    b = np.array(d["beats"]); db = np.array(d.get("downbeats", []))
    bpm = 60 / np.median(np.diff(b))
    row = {"bpm": round(bpm, 1), "first": round(b[0], 2), "last": round(b[-1], 2),
           "F(quarters)": round(mir_eval.beat.f_measure(ref_beats, b), 3),
           "F(half notes)": round(mir_eval.beat.f_measure(q[::2], b), 3),
           "F(half, odd phase)": round(mir_eval.beat.f_measure(q[1::2], b), 3)}
    if db.size:
        row["downbeat F(bars)"] = round(mir_eval.beat.f_measure(ref_bars, db), 3)
        row["downbeat F(odd bars)"] = round(mir_eval.beat.f_measure(ref_bars[::2], db), 3)
    gaps = np.diff(b); row["beat gap min/max s"] = (round(gaps.min(), 2), round(gaps.max(), 2))
    print(name, row)

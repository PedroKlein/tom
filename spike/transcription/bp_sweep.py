# basic-pitch with several thresholds on one input. usage: bp_sweep.py audio.wav label outprefix
import json, sys, itertools, contextlib
with contextlib.redirect_stdout(sys.stderr):
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict, Model
model = Model(ICASSP_2022_MODEL_PATH)
audio, label, out = sys.argv[1:4]
for onset, frame, minlen in itertools.product([0.3, 0.5, 0.6, 0.7], [0.2, 0.3, 0.4], [58, 100]):
    with contextlib.redirect_stdout(sys.stderr):
        _, _, ev = predict(audio, model, onset_threshold=onset, frame_threshold=frame, minimum_note_length=minlen, minimum_frequency=75, maximum_frequency=1400)
    notes = sorted([round(float(s), 3), round(float(e), 3), int(p)] for s, e, p, a, _ in ev)
    json.dump({"label": f"{label} on={onset} fr={frame} min={minlen}", "notes": notes}, open(f"{out}_{onset}_{frame}_{minlen}.json", "w"))

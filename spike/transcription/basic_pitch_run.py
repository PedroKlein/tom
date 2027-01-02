import json, sys, contextlib
with contextlib.redirect_stdout(sys.stderr):
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict
    _, _, ev = predict(sys.argv[1], ICASSP_2022_MODEL_PATH, onset_threshold=0.6, frame_threshold=0.4, minimum_note_length=100, minimum_frequency=75, maximum_frequency=1400)
json.dump({"label": sys.argv[3], "notes": sorted([round(float(s), 3), round(float(e), 3), int(p)] for s, e, p, a, _ in ev)}, open(sys.argv[2], "w"))

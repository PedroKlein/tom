// Runs inside `uv run` with basic-pitch's pins (see BASIC_PITCH_UV_ARGS). It prints one JSON object on stdout; basic-pitch's
// own chatter goes to stderr. A stem is transcribed only when it sounds through most of the recording: demucs can split a
// solo instrument across stems (a nylon guitar lands half in "guitar", half in "piano" and "other"), and then the mix is
// the better source. The thresholds are the ones that scored best against a human tab of a solo guitar recording (note
// F1 0.56 against 0.53 for basic-pitch's defaults). levelDb is the mix's loudness every 0.1 s, for finding where the music
// starts and ends.
export const TRANSCRIBE_PYTHON_SCRIPT = `
import argparse
import contextlib
import importlib.metadata
import json
import sys

import librosa
import numpy as np

RANGES_HZ = {"guitar": (75.0, 1400.0), "piano": (27.5, 4200.0), "bass": (30.0, 400.0), "any": (27.5, 4200.0)}
HOP = 2048

parser = argparse.ArgumentParser()
parser.add_argument("--audio", required=True)
parser.add_argument("--stem", action="append", default=[])
parser.add_argument("--instrument", default="any", choices=sorted(RANGES_HZ))
parser.add_argument("--beats-json")
parser.add_argument("--beat-source", default="allin1", choices=["allin1", "beat_this"])
parser.add_argument("--min-coverage", type=float, default=0.6)
args = parser.parse_args()

with contextlib.redirect_stdout(sys.stderr):
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict


def loudness(path):
    y, _ = librosa.load(path, sr=22050, mono=True)
    return y, librosa.feature.rms(y=y, frame_length=HOP * 2, hop_length=HOP)[0]


y, mix = loudness(args.audio)
level = librosa.feature.rms(y=y, frame_length=4410, hop_length=2205)[0]
sounding = mix > mix.max() * 10 ** (-40 / 20) if mix.size > 0 and mix.max() > 0 else np.zeros_like(mix, dtype=bool)
coverage = {}
source, source_path, instrument = "mix", args.audio, args.instrument

for spec in args.stem:
    name, path = spec.split("=", 1)
    _, stem = loudness(path)
    n = min(stem.size, mix.size)
    heard = sounding[:n] & (stem[:n] > mix[:n] * 10 ** (-15 / 20))
    coverage[name] = float(heard.sum() / max(1, sounding[:n].sum()))

best = max(coverage, key=coverage.get, default=None)

if best is not None and coverage[best] >= args.min_coverage:
    source = best
    source_path = dict(spec.split("=", 1) for spec in args.stem)[best]
    instrument = best if best in RANGES_HZ else args.instrument

low, high = RANGES_HZ[instrument]

with contextlib.redirect_stdout(sys.stderr):
    _, _, events = predict(
        source_path,
        ICASSP_2022_MODEL_PATH,
        onset_threshold=0.6,
        frame_threshold=0.4,
        minimum_note_length=100,
        minimum_frequency=low,
        maximum_frequency=high,
    )

if args.beats_json:
    with open(args.beats_json) as handle:
        grid = json.load(handle)
    beats, downbeats, beat_source = grid.get("beats", []), grid.get("downbeats", []), args.beat_source
else:
    _, frames = librosa.beat.beat_track(y=y, sr=22050, units="time")
    beats, downbeats, beat_source = [float(t) for t in frames], [], "librosa"

notes = sorted(
    [round(float(start), 3), round(float(end), 3), int(pitch), int(round(float(amplitude) * 127))]
    for start, end, pitch, amplitude, _ in events
)

print(json.dumps({
    "engine": "basic-pitch " + importlib.metadata.version("basic-pitch"),
    "source": source,
    "coverage": coverage,
    "durationSec": round(y.size / 22050, 3),
    "beatSource": beat_source,
    "beats": [float(t) for t in beats],
    "downbeats": [float(t) for t in downbeats],
    "levelDb": [round(float(v), 1) for v in 20 * np.log10(np.maximum(level, 1e-9))],
    "notes": notes,
}))
`;

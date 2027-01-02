# Spike: why "Learn from a recording" makes poor lessons

Throwaway measurement scripts, not product code. Nothing here is a tab, audio or other copyrighted material: the
reference tab (read from screenshots of a Songsterr page) and all audio stay in /tmp or ~/Tom/cache.

Song: "Eleanor Rigby (Jacob's Version)", 125 s, solo steel-string guitar and voice, 72 bars of 4/4 at about 151 BPM
(tab says 140), guitar tuned E C G D A E (string 2 up to C).

| script | what it does |
| --- | --- |
| `align.py` | tab notes (quarter-beat onsets) to recording times: synthesised tab vs recording, CQT + onset DTW after trimming leading/trailing silence |
| `evaluate.py` | onset/pitch P/R/F1 (mir_eval, 50 ms, offsets ignored) of Tom's score and of raw transcriptions against the aligned tab |
| `beats_eval.py` | beat and downbeat F-measure of a beat grid against the tab's quarters and bars |
| `chords_eval.py` | template chord chart on beat-synchronous chroma against the tab's chord names |
| `fingering_eval.ts` | Tom's `fingerPassage` given the tab's exact pitches vs the tab's strings/frets |
| `alphatex_notes.mjs` | alphaTex tab to reference notes through alphaTab |
| `bp_sweep.py`, `basic_pitch_run.py`, `yourmt3_run.py`, `beat_this_run.py` | run the candidate models |

Run everything with `uv run --no-project --python 3.11 --with …` (see the report for the exact deps).

## Audio-native LLMs (spike/astra-probe)

`spike/astra-probe` is a throwaway Pi Roam plugin: one agent tool that gets a held model provider's credentials for one
request (`ModelProvider.authorize`) and posts a local audio or video file to OpenAI's Responses API (`input_audio`) or to
a Gemini endpoint (`inlineData`). It was installed in the live Pi only for the test and removed afterwards.

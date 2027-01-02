# Tom Audio

Optional local media and DSP harness for Tom (YouTube cover pipeline, 6-stem separation, beat/section analysis, note transcription with basic-pitch into draft alphaTex, and measured-only mix diagnostics via `uv`/`uvx`).

See [docs/core-design.md](../../docs/core-design.md).

## Installing allin1

`uv tool install allin1` alone does not run: allin1 1.1.0 imports `madmom` without declaring it and calls a `natten` API removed in 0.18. Install it with the working pins (tested on Apple Silicon macOS with Apple clang 21):

```sh
CXXFLAGS=-Wno-invalid-specialization uv tool install allin1 --python 3.11 \
  --with git+https://github.com/CPJKU/madmom \
  --with natten==0.17.4 --with torch==2.7.1 --with setuptools \
  --no-build-isolation-package natten
allin1 --help
```

`natten` builds from source (about a minute). If a build failed once, run `uv cache clean natten` before retrying: the failed CMake cache is kept and makes every retry fail the same way.

## Transcription (basic-pitch)

Tom transcribes with [basic-pitch](https://github.com/spotify/basic-pitch) 0.4.0 (Apache-2.0), run through `uv run` with pins, so nothing is installed globally. To fetch it ahead of the first transcription:

```sh
uv run --no-project --python 3.11 --with basic-pitch==0.4.0 --with "setuptools<81" \
  --with scikit-learn==1.5.1 python -c "import basic_pitch"
```

basic-pitch 0.4.0 imports `resampy`, which needs `pkg_resources` (removed in setuptools 81), and its macOS CoreML model refuses scikit-learn above 1.5.1.

The result is a draft: pitches are what basic-pitch heard (Tom drops quiet overtones struck with a louder note an octave, a twelfth or two octaves below, and folds a softer re-attack of a ringing note into it), rhythm is snapped to sixteenths on allin1's beats. MuScriptor was tried and left out: its weights are CC BY-NC 4.0 and gated behind a Hugging Face login.

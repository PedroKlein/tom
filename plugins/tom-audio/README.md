# Tom Audio

Optional local media and DSP harness for Tom (YouTube cover pipeline, 6-stem separation, beat/section analysis, audio+video transcription with self-check loop, and measured-only mix diagnostics via `uv`/`uvx`).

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

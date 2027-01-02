# Tom

Personal music studio, practice harness, and learning environment built natively for [Pi Roam](https://pi.dev).

Named after *tom* (key/tone in Portuguese) and Tom Jobim.

## Plugins

- **`plugins/tom` (`pedroklein.tom`)** — Dedicated Pi Roam App (`tom.app`), portable multi-format music library, Live Practice Stages (Guitar, Piano, Vocals/Karaoke), generic sheet music & tab engine (`alphaTab`), 6-stem Web Audio mixer with `Signalsmith Stretch`, Rhythm Lab, a study space and Library files for the study items Tom proposes and you accept, human-only Composition Room, music-aware i18n, and the Tom Visual SDK.
- **`plugins/tom-audio` (`pedroklein.tom-audio`)** — Optional local media & DSP harness (`uv`/`uvx`-managed): YouTube cover pipeline (`yt-dlp`, `mlx-audio-separator`/`demucs`, `allin1`, `ffmpeg`), note transcription (`basic-pitch`) into draft alphaTex scores, and measured-only mix diagnostics (`Digital Ear`).

## Documentation

- [Core Design](docs/core-design.md) — philosophy, architecture, domain model, UX surfaces, workflows, and roadmap.

## Develop

```sh
source scripts/env.sh
npm run setup
npm run verify
scripts/lab.sh up
```

## License

MIT

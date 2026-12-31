# AGENTS.md

## What this repo is
**Tom** — a standalone Pi Roam music studio, practice harness, and learning environment (two plugins: `plugins/tom` and `plugins/tom-audio`). Zero dependency on Guri.

## Source of truth
- Design spec: `docs/core-design.md`.
- UI Mockups: Pi Roam mockup **"Tom — Music Workspace"** (in the `Tom` workstream). Compare built screens against the mockup with `pedroklein__mockups__mockup__check`.

## Non-negotiable rules
1. **Human-only authorship for compositions:** Never add any tool, prompt, or UI action that writes, rewrites, or suggests lyrics, melodies, or harmonies for a user's composition. Transcribing/charting the user's *own* recorded audio takes is allowed.
2. **Public MIT repo:** Never commit credentials, personal recordings, or private data. Write paths in tracked files as `~/…`.
3. **Standalone & flexible:** Keep domain modules opt-in, use Pi Roam `messages.ts` for i18n (plus regional note/chord conventions), and keep `plugins/tom` free of heavy Python/ML dependencies (those belong in `plugins/tom-audio` via `uv`/`uvx`).

## Checks
```sh
source scripts/env.sh
npm run verify
```

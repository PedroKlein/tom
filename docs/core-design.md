# Tom — Core Design Document

> **Tom** (*key / tone* in Portuguese, and a nod to Tom Jobim) is a flexible, standalone personal music studio, practice harness, and learning environment built natively for **Pi Roam**. Designed first for personal use across machines (guitar, piano, vocals, composition, production & mixing), and architected cleanly so any musician can install it and adapt it to their own instruments and goals.

---

## 1. Philosophy & Non-Negotiable Principles

1. **Human-Only Authorship for Compositions.**
   Tom **never** writes, suggests, or generates lyrics, melodies, or harmonies for your compositions — not in prompts, not in tools, not as "helpful ideas." Compositions are human art. Tom only reads/listens to what *you* created to organize your versions and takes, **transcribe/chart your own recorded takes** (capturing what you played, never inventing), surface relevant theory/voice-leading/mixing studies (*dúvidas de estudo*), and provide utility tools (recording takes, metronome, measured mix diagnostics).

2. **The Harness Absorbs Logistics (Effort Allocation).**
   Inspired by LearnHarness, your finite daily energy goes 100% into playing, listening, singing, and composing — never into maintaining empty templates, hunting for tabs, manually slicing YouTube covers, or writing practice logs by hand.

3. **Human-Accepted Knowledge & Transcriptions.**
   Agents *propose*; humans *accept or correct*. A YouTube cover transcription starts as an agent-verified draft you can argue with (*"bar 14 is fret 5, not open A"*). A skill/concept is marked **Held** only after a concrete check (conceptual, ear-based, or played cleanly at tempo).

4. **One Generic Notation & Audio Core, Specialized Instrument Stages.**
   Sheet music is not piano-only (classical guitar, vocals, winds, strings, and theory all rely on standard notation). Tom uses one shared notation engine and one shared multi-stem audio engine, while each instrument Stage composes its own hardware input, visualizers, and default layers.

5. **Flexible & Never Trapped in a Box (Built-in Stages + Agent-Crafted Visuals).**
   Different musicians work in wildly different ways. Domain modules are **opt-in**, and beyond Tom's built-in Stages, the agent can **create and live-edit bespoke interactive music visualizations** (Circle of Fifths, voice-leading ribbons, circular polyrhythm wheels, custom EQ plots, or rare instrument diagrams) powered by Tom's real Web Audio, notation, stem, and MIDI/mic primitives — and pin them to any Song, Skill, or Study.

6. **Portable, Open-Format Data.**
   Your musical life lives in plain folders you own — never locked in an opaque database. Clone your library on another computer and open Tom to see the exact same studio.

7. **Standalone & Native Pi Roam First.**
   Tom is completely standalone (zero dependency on Guri or other learning plugins). It registers a dedicated Pi Roam App (`tom.app`), custom Music Sessions, and Artifacts-style Stages, while playing nicely with existing Pi Roam plugins (`Places`, `Explainers`, `Ask`, `Plan`, `ADHD`, `Routines`, `Gateway`, `pi.html_widgets`).

---

## 2. Architecture: 2-Plugin Monorepo

The codebase lives in its own repository (`github.com/PedroKlein/tom`, completely separate from any user's personal music library repo), using the standard Pi Roam dev harness (`chord.plugins`, `scripts/env.sh`, `scripts/lab.sh`, `npm run verify`, Chromium `openPage` / `componentPage` tests, `npm run shots`).

| Plugin | Responsibility | Dependencies |
| --- | --- | --- |
| **`tom`** | Dedicated Pi Roam App (`tom.app`), portable library store (`libraryDir` / `recordingsDir`), opt-in domain modules (Instruments, Repertoire, Compositions with human-only guardrail, Drills, Ear Training, Vocabulary, References, Skills Dependency Map, Genre Lenses, Practice Logs), Guided Onboarding (including `tom-audio` dependency setup) & LearnHarness Measure diagnostic, music-aware i18n, async Teacher/Band sharing, Custom Music Session chrome & inline cards, Artifacts-style Live Practice Stages, Generic Sheet Music & Tab engine (`alphaTab` first; `VexFlow` only later if needed), 6-stem Web Audio mixer with `Signalsmith Stretch` (WASM/AudioWorklet), Guitar Fretboard, Piano Keyboard + Web MIDI Wait Mode, Rhythm Lab, Vocal Pitch Contour (`pitchy`), `svguitar`, and the **Tom Visual SDK**. | Pure Node + Browser APIs + npm/WASM (lightweight, works out of the box on any machine). |
| **`tom-audio`** | Optional local media & DSP harness: YouTube cover fetch (`yt-dlp`), 6-stem separation (`mlx-audio-separator` with `BS-RoFormer-SW` / `HTDemucs_6s` on Apple Silicon; cross-platform `audio-separator`/`demucs` fallback), beats/downbeats/sections (`allin1`), `ffmpeg` section clips & fretboard crops, pluggable Audio+Video transcription (native multimodal model via `Gateway` + local `MuScriptor` / MediaPipe hand-tracking grounding), synthesis self-check loop, and measured-only mix diagnostics (`Digital Ear` / `librosa` + `pyloudnorm`). | Optional local CLI/Python/MLX tools run in isolated **`uv` / `uvx`** environments, with guided install & health checks during setup; can later run on a remote worker. |

### Reuse of Existing Pi Roam Plugins
- **`Places`**: A `Music` place opening directly with `tom.app` (`opensWith`).
- **`Explainers`** (over `Artifacts`) & **`pi.html_widgets`**: Interactive theory/mixing explanations and bespoke agent-crafted music visualizations.
- **`Ask`**: Structured probing and conceptual checks.
- **`Plan` & `Routines`**: Weekly key rotation (*tom da semana*), resurfacing rusty songs, recurring practice templates.
- **`ADHD`**: Timed pomodoro practice blocks & side-questions.
- **`Gateway`**: Stable model alias (e.g. a native audio+video model like GPT-6.3 Astra or Gemini) for watching covers without hardcoding a provider.

---

## 3. Three-Tier Storage & Sync Model

Tom separates tiny canonical data, irreplaceable human audio, and huge regenerable caches:

| Tier | Config Key | Contents | Sync Strategy |
| --- | --- | --- | --- |
| **1. Library** | `libraryDir` | Per-item folders using the best native format for each piece: **JSON/JSONL** for structured metadata & append-only logs (`practice/YYYY-MM.jsonl`), **`.alphatex` / `.musicxml`** for scores, **`.md`** for lyrics & prose notes (compositions, genres, skills), and **`.html`** for pinned custom visuals. | **Git** (merge-safe per-item files, human-readable, portable across computers). |
| **2. Recordings** | `recordingsDir` | Composition takes (*gravações*), voice memos, practice recordings, own mix bounces. **Irreplaceable.** | **Cloud storage / Syncthing** (iCloud Drive, Dropbox, Syncthing — git-ignored if inside `libraryDir`, or pointed to an external synced path). |
| **3. Media Cache** | `cacheDir` | Downloaded YouTube videos/audio (`yt-dlp`), separated 6-stem audio files (`BS-RoFormer-SW`/`demucs`), `ffmpeg` clips & keyframes. **Huge & regenerable** from `sourceUrl`. | **Local-only** (git-ignored; re-fetched/re-separated on demand on another machine, or optionally cloud-synced). |

---

## 4. Flexible, Opt-In Domain Model

Users enable only the domains they need during Guided Setup (and can toggle them anytime).

1. **Instrument Profile (`Instrument`):**
   - Specific setups, not just generic names: *Nylon classical guitar (Standard)*, *Acoustic (DADGAD)*, *61-key MIDI keyboard*, *Voice (Baritone, comfort range G2–E4)*. Holds tuning, strings/range, MIDI/mic bindings, and default Stage notation layers.
2. **Song (Repertoire):**
   - `id`, `title`, `artist`, `instrumentIds[]`, `genreIds[]`, `state` (`want-to-learn` | `practicing` | `playable` | `rusty`), `key`, `tuning`, `capo`, `bpmTarget`, `bpmCurrent`, `bpmHistory[]`, `sourceUrl`, `sections[]` (`allin1`), `score` (`alphaTex` / MusicXML + audio/video sync points), `focusClips[]`, `verifiedBars[]`, `analysis?` (attachable Form & Harmonic Analysis layer), `lastPracticedAt`.
3. **Composition (Human-Authored, AI Read-Only for Art):**
   - `id`, `title`, `intention`, `instrumentIds[]`, `key`, `meter`, `bpm`, `originalVersion` (immutable v1), `versions[]` (timestamped human lyrics + chord/melody notes), `takes[]` (paths in `recordingsDir` + notes), `mixBounces[]` (linked to Mix Reports), `analysis?`, `studyQuestions[]` (*dúvidas de estudo* linked to Skills/Sessions).
4. **Technique Exercise / Etude (`Drill`):**
   - Scales, arpeggios, classical guitar *estudos* (Giuliani, Villa-Lobos), piano studies (Hanon/Schmitt), sight-reading drills, vocal warmups. Supports **12-key cycling**, **tempo ladders** (auto BPM ramp), and rep history.
5. **Ear Training & Short Transcriptions (`EarDrill`):**
   - Functional ear training (scale degrees in context, intervals, chord qualities & inversions, progressions, rhythmic dictation, **EQ-frequency ear training** for mixing) plus short **by-ear snippets** (a 4-bar solo or turnaround figured out without charting a whole song).
6. **Improvisation & Vocabulary (`Motif` / `Lick`):**
   - Reusable musical cells (a `ii–V–I` voice-leading move, Choro *baixaria*, neo-soul piano voicing) practiced across keys over backing loops.
7. **Listening & Reference Library (`Reference`):**
   - Recordings studied purely by ear/analysis (tone, phrasing, form, orchestration, mix reference tracks) without necessarily learning to play them note-for-note.
8. **Skill / Concept (Skills Dependency Map):**
   - `id`, `title`, `domain` (`theory` | `reading` | `guitar` | `piano` | `vocal` | `rhythm` | `ear` | `improvisation` | `mixing`), `status` (`locked` | `ready` | `checking` | `held`), `prerequisites[]`, `evidence[]` (passed checks, BPM milestones, or teacher verification), `terms` (multilingual/bilingual labels).
9. **Genre Lens:**
   - Curated study lens (e.g. *Bossa Nova*, *Samba*, *Choro*, *Classical Guitar*, *Jazz*) linking signature `RhythmPattern`s, playable Roman numeral harmony templates, reference `Song`s/`Reference`s & isolated stems, and interpretation/production traits.
10. **Rhythm Pattern:**
    - `id`, `name`, `meter`, `subdivision` (16th / triplet), `bars`, `bpmRange`, `lanes[]` (e.g. guitar `p` thumb + `i-m-a` chords, percussion, piano LH/RH), `genreIds[]`.
11. **Practice Log Entry:**
    - Append-only record written automatically when a Stage or Session wraps up: `date`, `durationMin`, `instrumentId`, `weeklyKey`, `blocks[]` (song/drill/clip, BPM achieved, ear/rhythm drills, checks passed), `endedOnEnjoyablePiece`.
12. **Mix Report (Measured-Only):**
    - `id`, `bouncePath`, `referencePath?`, `metrics` (ITU-R BS.1770-4 integrated/short-term LUFS, true peak dBTP, 1/3-octave spectrum dips & resonances, stereo correlation/width, clipping/DC checks — every value tagged `measured` | `estimate` | `derived`), `linkedStudyId?`.
13. **Attachable Form & Harmonic Analysis Layer:**
    - Optional structured layer on any `Song`, `Composition`, or `Reference`: form sections (`AABA`, `12-bar`, `Rondo`), Roman numerals, modulations, and voice-leading annotations.

---

## 5. Music-Aware Internationalization (i18n)

Designed in from day one so Tom feels native to musicians anywhere:
- **UI Localization:** Built on Pi Roam's native `messages.ts` pattern (no hardcoded English UI strings).
- **Regional Music Conventions (user-configurable):**
  - **Note naming:** Letter system (`C D E F G A B`) · Solfège (`Dó Ré Mi Fá Sol Lá Si`) · German (`H` / `B`).
  - **Chord symbols:** International (`Cmaj7`, `Cm7(b5)`, `Cdim7`) · Brazilian (`C7M`, `Cø`, `C°`).
- **Optional Bilingual Study Mode:** Display music terminology in two languages side-by-side (e.g. `PT-BR ↔ EN`: *Dominante secundário / Secondary dominant*, *Condução de vozes / Voice leading*) for learners who study from international resources.

---

## 6. Async Collaborative Multiplayer (Teacher, Mentor & Band)

Leveraging Pi Roam's native workspaces, roles (Owner/Editor/Viewer/Guest), and comments — **async & collaborative only** (real-time online jamming is explicitly out of scope due to network latency):
- **Teacher ↔ Student / Mentor Review:**
  - Invite a teacher to a Music workspace (or specific Song/Composition).
  - Listen to recorded takes (*gravações*) or practice clips and leave **bar- or timestamp-pinned comments** (*"relax your thumb on bar 14"*).
  - Propose a fingering/tab edit, assign a Focus Clip or Drill, or **verify a Skill** on the student's Skills Map.
- **Band / Duo / Roda Prep:**
  - Share a transposed Song chart + synced stems (*"Garota de Ipanema in F at 120 BPM"*) or share a Mix Report for A/B feedback.
- **Co-Writing:**
  - Share a human-authored Composition Room with another musician (same human-only guardrail for AI).

---

## 7. UX, Pi Roam Surfaces & Adaptive Visuals

### A. Dedicated Pi Roam App (`tom.app`)
- **Guided Onboarding:** 4-step first-run flow (Library & Sync paths → Instruments, opt-in domains & live Web MIDI / Mic hardware check → Goals, daily budget, i18n/bilingual mode → Optional read-only Obsidian import).
- **Studio Home:** Global top-bar Metronome + Tuner, *Tom da semana* (weekly key), quick-resume Stage/Karaoke cards, Repertoire table, weekly practice chart, and human-only Compositions shelf.
- **Composition Room:** Full-canvas side-by-side Working Draft vs. Original v1, cloud-synced *gravações* with waveforms & 1-click recording, measured Mix Check, and *Dúvidas de estudo*.
- **Rhythm Lab:** Interactive subdivision grid, gap-click / off-beat / polyrhythm metronome, and millisecond rush/drag timing feedback from mic or MIDI.
- **Genre Study Room:** Curated lens uniting signature grooves, playable harmony templates, reference songs/stems, and interpretation/mixing traits.
- **Skills Dependency Map:** Visual left-to-right prerequisite graph with a right-hand inspector showing linked songs/compositions and 1-click LearnHarness study launch.

### B. Custom Music-First Session
Using Pi Roam's `SessionParts`, `ToolCards`, `EntryRenderers`, and `ComposerParts`:
- **Music Transport Header:** Current song/key, live metronome, tuner pill, session timer, and `Open Stage Artifact`.
- **Inline Music Cards:** YouTube cover pipeline progress (`ToolCard`), playable chord/progression & staff cards (`EntryRenderer`), interactive ear/theory LearnHarness check cards, and measured Mix Diagnostic cards.
- **Music Composer:** `Record riff / hum` mic button beside Send + contextual practice quick-chips below.

### C. Artifacts-Style Live Practice Stages (`tom.stage`)
Full-canvas interactive view beside a collapsible Tom chat column:
- **Shared Core:** Click any note to jump, drag across bars to snap a loop, Focus Mode (saved bar clips), auto Speed Ramp (75% → 90%), 6-stem mixer + `Signalsmith Stretch` slowdown/transpose, and toggleable **Generic Sheet Music layers** (Standard notation, Tab, Chord symbols, Roman numerals, Fingerings, Lyrics).
- **Guitar Stage:** Synced cover video with hand/fret callouts + standard notation/tab (including classical guitar `p-i-m-a`) + capo-aware interactive fretboard.
- **Piano Stage:** Engraved Grand Staff (treble + bass) + LH / RH / Both hand isolation + Web MIDI **Wait Mode** + live white/black-key keyboard.
- **Vocal / Karaoke Stage:** Vocal stem mute / 25% guide / full + formant-safe key shift + shared melody staff & synced lyrics/chords + live `pitchy` pitch contour.

### D. Adaptive / Agent-Crafted Music Visuals ("No Box" Layer)
- Built-in Stages cover everyday practice with zero latency; when a musical concept, song passage, or uncommon instrument doesn't fit a fixed box, **Tom's agent can generate and live-edit bespoke interactive HTML/SVG visuals** (via `pi.html_widgets` / `Explainers`).
- `tom.stage` exposes a lightweight **Tom Visual SDK** to those visuals so they aren't dead pictures — they can play exact chords/notes via Web Audio, seek/loop active stems, render `alphaTex` staves, and read live Web MIDI or mic pitch.
- Useful custom visuals can be **pinned/saved** inside `libraryDir` on any Song, Skill, Drill, or Genre for reuse.

---

## 8. Key Premade Workflows

1. **Learn a Cover (YouTube → Synced Stage):**
   `yt-dlp` download → `allin1` beats & sections → `mlx-audio-separator` 6 stems → `ffmpeg` section clips & fretboard crops → native audio+video model (via `Gateway`) watches & listens section-by-section (with optional `MuScriptor` / MediaPipe hand-position grounding) → **synthesis self-check loop** compares generated `alphaTex` audio against the isolated instrument stem → opens synced **Practice Stage** where you can refine any bar in chat.
2. **Karaoke / Vocal Practice:**
   Mute vocals (or 25% guide), transpose to vocal comfort range with formant preservation, display melody staff + synced lyrics/chords + live pitch contour, optionally record a take to `recordingsDir`.
3. **Daily Practice Session (30–40m full / 15–20m short fallback):**
   Tom checks *Tom da semana*, rusty songs, drills, and Skills Map gaps → proposes a balanced plan (Technique/Drills, Theory/Reading, Ear/Rhythm, Repertoire/Play — always ending on something enjoyable) → opens Stages as you go → auto-logs BPMs and duration.
4. **Study Entry & LearnHarness Loop (Theory, Reading, Rhythm, Ear, Mixing):**
   **Measure** (interactive sheet/ear/MIDI/think-out-loud probe — no self-rating dropdowns) → **Plan** (minimal dependency tree on Skills Map) → **Step + Check** (one step at a time using inline cards, bespoke visuals, `Explainers`, and `Ask`) → mark Skill **Held**.
5. **Composition Companion & Mix Check:**
   You write lyrics/chords and record takes in Composition Room → tag *dúvidas de estudo* → drop a bounce for measured-only `Digital Ear` A/B comparison against a reference track → launch a targeted Theory or Mixing study (or share with a mentor for bar-pinned feedback).

---

## 9. Implementation Roadmap (Phased)

- **Phase 1 — Repo & `tom` App Foundation:** Scaffold `github.com/PedroKlein/tom` (2 plugins: `plugins/tom` + `plugins/tom-audio`), 3-tier folder config, multi-format per-item `libraryDir` store, music-aware i18n (`messages.ts` + note/chord conventions + bilingual mode), flexible opt-in domain schemas, `tom.app` shell (Studio Home, Repertoire, human-only Composition Room, Guided Onboarding with `uv` dependency setup, read-only Obsidian importer).
- **Phase 2 — Generic Notation, Audio Core & Visual SDK (inside `tom`):** `alphaTab` shared notation engine (standard staff, grand staff, tab, Roman numerals), Web Audio multi-stem player + `Signalsmith Stretch` WASM worklet, synced video + A–B loop + Focus Mode, Guitar Fretboard, Piano Keyboard + Web MIDI Wait Mode, Vocal Karaoke + `pitchy`, Rhythm Lab, and the **Tom Visual SDK** for agent-crafted custom visuals.
- **Phase 3 — `tom-audio` Media & DSP Harness (`uv` / `uvx`):** Guided tool health-check & installer + `yt-dlp` + `mlx-audio-separator` (with cross-platform fallback) + `allin1` + `ffmpeg` section/hand slicer + pluggable Audio+Video transcription (via `Gateway` + local `MuScriptor`/MediaPipe grounding) + synthesis self-check loop + `Digital Ear` mix analyzer.
- **Phase 4 — Custom Music Session, LearnHarness & Async Multiplayer:** `SessionParts` transport header, inline playable `EntryRenderers` & `ToolCards`, `ComposerParts` mic/chips, Interactive Level Probe, Skills Dependency Map, Genre Study Rooms, `Routines` integration for *Tom da semana*, and Teacher/Band bar-pinned comments & skill verification.

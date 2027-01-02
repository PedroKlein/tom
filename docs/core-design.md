# Tom: Core Design

Tom is a standalone Pi Roam music harness. The agent makes study material tailored to the person; the person makes the art. This is the target design after v1, not a description of features already wired on main.

## Product boundary

Tom starts with an empty library. A conversation, an Obsidian import or a human edit adds material, never an installer, starter tree or visible preset catalog. Ask for a style, a difficulty or a practice goal in the app. Tom can research it, propose material, and revise it after actual practice. Genre names and study paths are not a finite product taxonomy.

**Human-only authorship for compositions stays unchanged.** Tom never writes, rewrites or suggests lyrics, melodies or harmonies for the person's compositions, in chat, tools, visuals or files. Transcribing or charting the person's own recorded takes is allowed, with the take linked and no invented material. Human composition versions and original v1 remain protected. Recording, organization, descriptive analysis and measured mix diagnostics remain allowed.

Agent-generated rhythm patterns, drills, ear exercises, motifs and harmonic examples are allowed for independent study. Calling a composition suggestion an exercise does not make it permissible. A question arising from a composition can lead to general study of a concept, but not a proposed replacement passage or continuation for that composition. Check intent and destination, not just forbidden words. Unclear composition-related requests require clarification before generation.

## Learner context

The agent reads a scoped learner snapshot before proposing material:

- Profile: instruments, tunings, comfortable ranges, MIDI/mic bindings, enabled domains, language and note/chord conventions, available time and accessibility needs.
- Goals: what the person asked to play or understand, their priorities and optional deadlines. No mandatory curriculum.
- Probes: generated checks with item revision, question, response, date, instrument and evaluation. Unknown ability stays unknown until observed; no fixed level questionnaire or self-rating gate.
- Practice: append-only sessions, actual clean and failed BPMs, repetitions, timing results, check responses, duration, rusty repertoire and the person's notes.
- Skills: a generated skill path is a study item like any other. What the person has actually mastered lives in the learner record (`learner/skills.json`): each held skill with its evidence. Accepting an item is not evidence of mastery. Held requires a recorded check or teacher verification.

Persist editable profile and goals at `libraryDir/learner/profile.json` and `goals.json`, probe results in `learner/probes/YYYY-MM.jsonl`, held skills with evidence in `learner/skills.json`, and practice in the existing `practice/YYYY-MM.jsonl`. Snapshot references include timestamps and revisions so each proposal explains why it exists. Measured, human-reported and agent-inferred evidence remain distinguishable. Never invent achieved BPMs or treat missing data as failure. Ask for a short probe when no baseline exists.

Probes are graded by whoever can grade them reliably. The app grades objective answers: notes played (MIDI or mic pitch), timing offsets and multiple choice. The agent grades open answers, such as think-aloud explanations, and writes its reasoning with the grade. The person can always override a grade; the override is recorded beside the original.

## Portable study library

Keep three storage tiers: canonical editable files in `libraryDir`, irreplaceable audio in `recordingsDir`, and regenerable downloads/stems/clips in `cacheDir`. Recordings and cache are excluded from library Git sync. Machine configuration holds paths; tracked examples use `~/Music/Tom`. No credentials or personal audio in the public repository. A take recorded with Record riff / hum in a session's composer stays in the server's memory until the message carrying its chip is sent; the send saves it to `recordingsDir/takes/` (the audio and a JSON sidecar naming the session and conversation) and gives the agent its path. A take removed from the composer or never sent is never written.

A **topic** is an editable collection named for a request, such as “Partido alto on nylon guitar”. It is not a new domain room. `topics/<id>/topic.json` stores title, request, its session ID, instrument IDs and ordered study-item IDs. Research sources (links with a short note and access date) live in `topics/<id>/sources.json` for as long as the topic exists, and items cite them by ID. An item can belong to several topics without duplicating its content.

A **study item** is a versioned envelope around reusable domain content. `studies/<id>/item.json` stores:

- `schemaVersion`, `id`, `kind`, title, instrument/skill references and timestamps;
- `purpose: study`, creator (`agent` or `human`) and creator reference;
- originating request text/reference, Pi session/conversation IDs, cited source IDs from the topic, learner evidence references and uncertainty notes;
- immutable revision IDs, current accepted revision, pending revision, and per-revision state (`proposed`, `accepted`, `dropped`, `superseded`), decision author/time and adaptation reason;
- typed payload reference and ordered render blocks, each referencing files or entity IDs rather than copying authoritative content.

The payload lives in the same folder (`studies/<id>/rev-<n>/`) and is validated by the existing entity parser for its kind (`parseRhythmPattern`, `parseDrill`, `parseEarDrill`, `parseMotif`, `parseGenre`, `parseSkill`). The top-level collections `genres`, `rhythm-patterns`, `drills`, `ear-drills`, `motifs` and `skills` are deleted. There is no migration, import, compatibility layer or backup for v1 items. Explanation, probe and plan payloads are new and live in the same folder. Scores use `.alphatex` or `.musicxml`, explanations `.md`, structured blocks `.json`, and bespoke visuals `.html`. Each revision records its payload paths. Acceptance switches the accepted pointer atomically; an update never overwrites the accepted revision. A dropped item stays on disk marked `dropped`, out of normal browsing and playback, so Tom reads it and does not propose the same thing again. The person can still delete its folder. Human edits retain original provenance and add a human revision. External edits are validated before use; conflicts produce a diff, not silent replacement. Multiple-file proposals must be recoverable and must not expose half-written accepted items.

| Kind / existing entity | Payload retained | Shared presentation |
| --- | --- | --- |
| Genre lens / `Genre` | Links to patterns, references, songs, interpretation and production notes; study-only harmony examples | Explanation, rhythm grid, score, audio and linked items |
| Rhythm / `RhythmPattern` | Meter, subdivision, lanes, bars and BPM range | Editable rhythm grid, audio; open live Rhythm Lab |
| Technique / `Drill` | Instrument, tempo ladder, key cycle and rep history | Score, fretboard/keyboard, ladder controls and audio |
| Ear exercise / `EarDrill` | Exercise kind, stimulus/answer data and attempt history | Audio and check question; answer hidden until response |
| Vocabulary / `Motif` | Study notation, harmonic context, source and practiced keys | Score, fretboard/keyboard and loop audio |
| Skill path / `Skill` | Ordered steps, prerequisites and terms; mastery evidence stays in `learner/skills.json` | Linked steps, check questions; optional graph visual |
| Probe | Generated task, response schema and rubric | Check question, score, audio or instrument input |
| Explanation, plan, custom visual | Markdown, ordered study links or sandboxed HTML | Text, linked blocks or Tom Visual SDK host |

Blocks are score, rhythm grid, keyboard/fretboard, audio player, check question, explanation text and practice controls (tempo ladder/key cycle). Compose these in one flexible study space. Only use bespoke Visual SDK HTML when these blocks cannot express the interaction. Pin visuals to study items as well as existing entities. The SDK keeps notation, synth, transport, stems and opt-in MIDI/mic access; it does not gain filesystem or composition-writing powers. Render untrusted HTML in the existing isolated host, with explicit hardware consent and constrained bridge methods.

Songs, references, instruments, human compositions and measured Mix Reports remain first-class records. They can be linked from topics without becoming agent-authored art.

## Agent tools and decisions

These are proposed tools, not current exports. Today `worker.ts` exposes four display tools only: `tom_cover_pipeline`, `tom_show_chord_card`, `tom_show_learnharness_check`, `tom_show_mix_diagnostic`. Reuse their rendering; they do not create library material, and they only return payloads rather than placing entries.

| Tool | Inputs and result | Required guardrail |
| --- | --- | --- |
| `tom_format_examples` | Kind; returns one or two hidden examples with their payload, blocks and a note on how they were tailored | Read-only; examples never written to the library |
| `tom_read_context` | Instrument/topic IDs, date range; returns profile, goals, evidence, recent practice, relevant accepted items and revisions | Workspace access, enabled domains, scoped reads; no unrelated private recordings |
| `tom_create_topic` | Title, request reference, instrument IDs; returns empty topic ID | Validate ownership and references; no generated musical content or composition writes |
| `tom_propose_study` | Topic ID, kind, typed payload/files, render blocks, request reference, evidence refs, sources, uncertainty; writes proposed revision and returns preview/diff | Study intent, no composition destination or disguised continuation, schema/score/reference validation, safe paths and visual sandbox policy |
| `tom_update_study` | Item ID, expected accepted revision, replacement payload/blocks and reason/evidence refs; returns a pending revision with diff | Same study boundary; optimistic revision check; preserve accepted content and history |
| `tom_propose_learner_update` | Profile/goal patch, expected revision and reason | No invented evidence, no silent changes to goals, scope and human review |
| `tom_record_practice` | Run/item revision IDs, duration, reps/BPM/check results, source and timestamps | Append-only, deduplicate run events, validate measurement source; cannot fabricate performance or grant Held from agent assertion |
| `tom_open_practice` | Accepted item ID/revision, instrument, Stage or Rhythm Lab | Accepted content only, instrument compatibility, existing media permission and hardware consent |

Create and update tools write proposals immediately into ordinary library files, but do not publish them as accepted material. The agent cannot approve its own work. Human-only app actions `accept`, `edit`, `drop` take proposal ID and expected revision; batch acceptance must explicitly name the selected items. Enforce person authorization server-side, not through a client boolean. Revalidate files on acceptance. Editing can use a form or file editor; asking chat for a change creates another proposal. Ordinary human file edits remain possible and are attributed on reload, never mistaken for agent approval.

All mutating entry points share path confinement, workspace permissions, domain validation, provenance and authorship checks, including store, collaboration and session boundaries. Keep the existing composition authorship validators; replace broad text-only session checks with context-aware study validation without weakening composition protection. Do not rely on labels, regexes or prompts alone. Composition art paths are unavailable to study tools. Own-take transcription stays a separate guarded flow requiring a known human take.

## In-app conversation and proposals

`tom.app` hosts real Pi Roam sessions, not a separate chat database or a simulated assistant. An embedded-chat spike (`docs/spikes/embedded-session-chat.md` on branch `spike/embedded-session-chat`) proved the pieces below in Chromium; it follows the pattern of Pi Roam's onboarding tour.

- **Embedding.** tom.app draws the conversation with `Transcript`, `SessionComposer` and `TranscriptDock` from `/v1/web/transcript`, and finds the session's conversation with `useMainConversation` from `/v1/web/sessions`. The composer shows only when `AgentConversation`'s `can.send` is set; otherwise the transcript is read-only. The reader's role on the session decides this, with no extra permission. Tom's ToolCards, composer parts and EntryRenderers render inside it.
- **Place tree.** Tom has its own non-leaf workspace kind right under Pi. It opens with tom.app and carries the single `MusicSessionKind` thing. The home session and the per-topic sessions are its children and inherit Tom's tools through `thingHarness`, which already counts things above the session. Ordinary Pi conversations elsewhere get no Tom tools.
- **Sessions.** There is one home session plus one session per topic, so each subject keeps its own history; switching topics switches sessions. Tom's server makes them with `makeWorkspace(..., SessionWorkspace, ...)` in a remote run as the signed-in owner. It stores their ids persistently in the Tom store, and remakes a session that was archived or removed. When a home request needs saved material, Tom creates the topic and its session and continues there. Opening a session outside Tom shows the same messages, with native permissions, cancellation, history and tool output.
- **Header.** `Transcript` does not draw the session's `SessionParts` header, so tom.app draws its own music header (topic, tempo, tuner, open Stage) above the transcript.
- **Side provider.** tom.app provides a `SessionSideProvider`, so a run's steps and "open" cards have somewhere to open.
- **Model.** Tom does not pass a `model` when it makes a session. A new session takes its model from the nearest session defaults; when there are none, the embedded composer says no model is chosen and its own picker sets one.
- **Proposal cards.** EntryRenderers only draw entries that server code places with `SessionControl.send({ entry })`; a tool's returned payload alone is not drawn as an entry. The proposal tools therefore place each proposal card as a Tom entry in the conversation, and the card reads the item's current state from the library, so an accept, edit or drop made elsewhere shows on it.

Home's main entry is the conversation. First run shows “Your library is empty”, a composer, setup and Obsidian import links and no example songs, skills or grooves. Setup collects only relevant paths, instruments, goals and language; a probe is optional and generated from the request.

During conversation, proposals appear as preview cards with creator, request, evidence, source/uncertainty, files and Accept / Edit / Drop. Partial acceptance is normal. Accepted cards link to the topic's study space; pending revisions show a diff beside the currently accepted material. Generation failures leave the accepted item usable and offer retry. No background adaptation silently changes tomorrow's work.

After practice, Tom cites the log: for example, 56 and 60 BPM clean, 64 uneven. It proposes a revised 60/62/64 ladder and next syncopation check, with the old ladder visible. These are illustrative values, never defaults or claims about a new user. After each logged practice Tom may propose adaptations; they are only proposals until the person accepts them. Weekly plans, key rotation and rusty-song reminders are generated from goals and history, with human acceptance. Weekly scheduling through Routines is off until the person turns it on.

## Screens that remain

The navigation is conversation, requested topics, library and settings. There are no separate genre, skills, drills, ear or level-probe catalog rooms. Repertoire, compositions, mix reports and teacher feedback use library detail/edit views and shared blocks. Composition details keep the visible “Human-authored · AI read-only” notice and protected original/version history.

Dedicated performance screens remain where real-time input and transport need stable layouts:

- Guitar Stage: shared score/tab, synced video, fretboard and fingering layers.
- Piano Stage: grand staff, LH/RH isolation, keyboard and MIDI Wait Mode.
- Vocal Stage: lyrics/score, vocal guide gain, formant-safe transpose and live pitch contour.
- Rhythm Lab: accepted library pattern, editable grid, metronome and calibrated mic/MIDI timing feedback. Ad hoc human edits can be saved as human revisions.

Stages read accepted study revisions or selected library songs, scores and media; show the source path and return link. Keep A–B loops, focus clips, speed ramp, six-stem mixer and shared notation. Missing stems/media have explicit unavailable states; synthesized drills do not pretend to have separated stems. Rhythm Lab opens empty with a library picker or “Ask Tom for a pattern”, never `PRESET_GROOVES`. A collapsible chat column continues the same topic session without owning the real-time audio loop.

## Platform and retained scope

Two plugins remain: lightweight `tom` for domain/store, app, session harness, notation/audio engines, hardware and Visual SDK; optional `tom-audio` for isolated `uv`/`uvx` media and DSP jobs. No dependency on Guri. Keep opt-in modules, EN/PT-BR `messages.ts`, regional notes/chords and bilingual study terms.

Keep cover fetch, beat/section analysis, six-stem separation, transcription with human correction, measured-only mixing and async teacher/band review. Long jobs expose progress, cancellation and errors.

**Learn from a recording** is a person's action, never the agent's: on the Ask Tom home and in the song library the person pastes a link yt-dlp reads or drops an audio or video file. Tom's server (`TomLearn`, people only) runs the steps one at a time through Tom Audio's server contract (`TomAudioCovers`, which only Tom's server may hold; `tom` reaches it as a package dependency on `tom-audio`'s contract): download or import, stems, beats and sections (allin1), transcription. Each step shows its status and time; a missing tool names itself with its install hint from the health registry; a cancelled run deletes what it wrote. The result is a song whose `media` points at `cacheDir/media/<key>/` (source audio, downloaded video, stems, `beats.json`); a dropped video moves to `recordingsDir/imports/`. Transcription runs Spotify's basic-pitch (Apache-2.0) in a pinned `uv` environment: it transcribes the guitar or piano stem when that stem sounds through most of the recording, else the mix (demucs can split a solo instrument across stems), and Tom writes the notes as a draft `score.alphatex` on allin1's bars with one sync point per bar, so the Stage's score follows the recording. When it can't run, the song keeps `media.transcriptionUnavailable` with the reason and install hint; Tom never writes a made-up score. The agent transcribes a sent take (only files in `recordingsDir/takes/`) or a learned song's audio or stem (only inside its media folder) with `tom_transcribe_recording`, to chart and explain what the person played; the result never feeds composition writing. The model gateway can't take audio (its models accept text and images), so there is no Gateway transcription. Mix values retain measured/derived/estimate provenance. No real-time network jamming.

## Hidden format examples

The agent reads them with `tom_format_examples` before its first proposal of a kind (few-shot), and the tool descriptions point to it. Keep one or two small examples per kind in `plugins/tom/src/examples/` as private-to-the-agent repository resources, not library seeds or UI choices. They demonstrate schemas, block composition and safe Visual SDK use, with study provenance. They are never copied into the library, suggested as a default curriculum or counted as user content. Retire the visible curated genre registry, starter skills, fixed probe bank, default drills/motifs and demo Stage material. Keep generic rhythm arithmetic, scoring, transposition, key-cycle and tempo-ladder engines. A format example is not musical authority; style claims need sources or an uncertainty label.

## Roadmap from main

Main through PR #19 already starts empty. This roadmap replaces the completed v1 phases; none of the new proposal/session persistence contracts should be treated as implemented.

1. **Library contract and safety.** Add learner/topic/study envelopes, revisioned proposals, block schemas and validated file access. Reuse entity parsers, atomic store writes and authorship rules. Delete the v1 collections; no migration or backups. Human art (songs, compositions, recordings, mix reports) is untouched. Prove create/read/edit/reject/conflict/reload behavior and composition-write rejection before exposing generation.
2. **Agent write loop and embedded chat.** Add scoped context/propose/update tools that place proposal cards with `SessionControl.send({ entry })`, human decision RPCs, the Tom workspace kind, server-made home and topic sessions with stored ids, and the embedded transcript with Tom's header and side provider. Reuse entry/tool cards. Prove a fresh install has no content and a real request produces editable files; accepting some and dropping others survives restart. Add source-linked learner/probe and practice evidence.
3. **One flexible study space.** Build shared blocks and topic composition, port existing drill/ear/genre/skill functionality to data-driven renderers, add study pinning to Visual SDK. Remove catalog routes and runtime content registries; retain only a few hidden format fixtures. Preserve human repertoire/composition/mix detail flows without dedicated catalog rooms. Test EN/PT-BR, dark/light and keyboard access.
4. **Library-fed live practice and adaptation.** Replace Stage demo sources and Rhythm Lab presets with accepted library bindings, reuse transport, MIDI/pitch and timing engines. Wire append-only practice evidence to proposed next steps and weekly plans. Verify real hardware/media paths separately from mocks, acceptance before adaptation, and no fabricated measurements. Retain optional DSP tooling and asynchronous review.

**Delete:** `CURATED_GENRE_LENSES` and `createStarterGenres`, `createStarterSkills`, `LEVEL_PROBE_ITEMS`, `PRESET_GROOVES` and `getPresetGroove`, `createDefaultTechniqueDrill`, `createDefaultVocabularyMotifs`, `createDefaultByEarSnippets`, the demo `GUITAR/PIANO/VOCAL_STAGE_PRESET` content, and the routes `GenreLensView`, `SkillsMapView`, `DrillsEarLabView`, `LevelProbeView` as fixed rooms. Two or three of these move to `src/examples/` as format examples. Also delete the `genres`, `rhythm-patterns`, `drills`, `ear-drills`, `motifs` and `skills` library collections with their store code and filters. No migration, import, compatibility layer or backups.

**Keep:** domain parsers and authorship guards, `library-store` and `fs-utils`, config, i18n, importer, notation and audio engines, Stages, rhythm grid/timing/smart metronome, tempo ladder and key cycle, transposition, ear prompt generators, skills graph layout (as a renderer), Visual SDK, collab, Repertoire, Composition Room, Mix Lab, onboarding, `tom-audio`.

**Build:** learner files (profile, goals, probes, skills), topics and study envelopes with revisions, the agent tools above, the decision RPCs, the embedded session, the study space with shared blocks, and library-fed Stages and Rhythm Lab.

Each phase needs bounded automated tests and a comparison against the revised Tom mockup before delivery. No plugin code changes are part of this design revision.

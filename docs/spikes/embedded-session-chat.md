# Spike: a real session embedded in tom.app

Throwaway, branch `spike/embedded-session-chat`. Never merge it.

**Question.** Can `tom.app` show a real Pi Roam session (transcript and composer) inside its own layout, make that
session itself (a home session and one per topic), attach `MusicSessionKind` so the agent there gets Tom's tools,
and render Tom's ToolCards and EntryRenderers inline?

**Answer: yes, all of it, proven by `plugins/tom/test/embedded-chat-spike.test.ts`** (Chromium `openPage`, passes in
`npm run verify`). The test opens the unlisted app `pedroklein.tom.chat-spike`, which asks Tom's server for the home
session, picks the faux model in the embedded composer, sends a message, and sees the `tom_cover_pipeline` tool
card, Tom's composer parts (Record riff, quick chips), the answer, and a `ChordProgressionEntry` rendered by Tom's
`entryRenderer` after server code placed it with `SessionControl.send`. Then it switches to the "Bossa comping" topic, which is
a separate session with its own history, and the tool card renders there too.

## What it uses

- Web: `Transcript`, `SessionComposer`, `TranscriptDock`, `AttachDrop`, `useMarkRead` from
  `@earendil-works/pi-roam/v1/web/transcript`; `useMainConversation` from `/v1/web/sessions`; `AgentConversation`
  from `/v1/sessions` (its `can.send` decides whether the composer shows). Same pattern as Pi Roam's own onboarding
  tour (`plugins/onboarding/tour-chat.tsx`) and subagent pane. No extra permission: the reader's role on the session
  decides it.
- Server: `makeWorkspace(things, SessionWorkspace, { workspace: place, name, input: {}, by: { kind: "person", person } })`
  and `makeThing(things, MusicSessionKind, …)` from `/v1/server`, called in a Tom remote (`TomChatSpike.open`) as
  the signed-in owner (`admitOwner`), as onboarding's `Onboarding.open` does.
- Place tree: a Tom workspace kind `pedroklein.tom.studio-place` (non-leaf, `opensWith` tom.app) right under Pi,
  carrying the one `MusicSessionKind` thing; home and topic sessions are its children and inherit it (the tools gate
  through `thingHarness` already counts things above the session).
- `SessionControl.send({ entry })` (`/v1/sessions`) places a Tom entry kind in the conversation from server code.

## Gaps found

- The session's `SessionParts` header slot (Tom's transport header) is drawn by the session's own frame, not by
  `Transcript`: tom.app draws its own header. Composer parts do render.
- Without `SessionSideProvider` a run's line and an `open` card have nowhere to open; tom.app should provide one
  (onboarding does) or accept that steps don't open.
- A new session takes its model from the nearest `pi.sessions.defaults`; with none, the embedded composer says "No model
  is chosen" and its own picker fixes it. Tom should either rely on that or make the session with a `model`.
- The spike keeps the place and session ids in memory. A real build stores them (as `OnboardingStore` does) and
  remakes archived or removed ones (`things.archivedOf`).

# bb-plugin-multiplayer

Native BB plugin that makes BB itself multiplayer for teams (seeded with **Gorka**, **Hank**, and **Sami**, extensible via CLI and RPC) — with zero manual member switchers.

## Features

1. **Personal Invite Links (Zero Switcher)**
   - `bb multiplayer invite <slug>` generates a cryptographic one-time invite URL (`GET /api/v1/plugins/multiplayer/http/join?token=...`).
   - Opening the link permanently binds that browser/phone to the member's identity via an `HttpOnly` cookie (`bb_mp_device`) + `localStorage` device token verified against SQLite (`bb.storage.database()`).
   - Manage devices anytime via `bb multiplayer sessions` and `bb multiplayer revoke-session <sessionId>`.
2. **Agent ON / OFF Switch per Thread**
   - Crisp **Agent: ON / OFF** toggle right in `experimental_threadHeaderRow`, persisted per thread in `bb.storage`.
   - When **Agent is OFF**, `message.dispatch` saves human messages straight into live **Team Chat** without waking the AI agent. Mentioning `@agent` or switching Agent ON wakes the AI with speaker attribution (`[Hank]: ...`).
3. **Human-to-Human Team Chat Inside BB**
   - Live **Team Chat** panel tab (`experimental_tab`) + right-rail launcher (`experimental_threadRail`) per thread with realtime messaging, typing indicators, `@mentions`, and 1-click `@agent` wake.
4. **Live Presence**
   - Colored avatar pills in `experimental_threadHeaderRow` showing who is viewing/typing (`Gorka · Hank (typing...) · Sami`).
   - Subtle colored presence dots in `experimental_threadRowMetadata` for active multiplayer threads in the sidebar.

---
name: multiplayer
description: Manage BB Multiplayer personal invite links, team profiles, live thread presence, bound device sessions, and per-thread Agent ON/OFF mode with `bb multiplayer`.
---

# BB Multiplayer

Use the `bb multiplayer` CLI to invite teammates with one-time personal links, inspect live presence, and manage team profiles and bound devices.

## Commands

- `bb multiplayer invite <slug> [--ttl-hours 72] [--base-url <url>] [--json]` — Generate a one-time personal invite link (`/api/v1/plugins/multiplayer/http/join?token=...`) that permanently binds the recipient's browser/phone to `<slug>` (no manual identity switcher).
- `bb multiplayer status [--json]` — Show online team members, bound device count, active threads (with Agent ON/OFF state), team chat counts, and recent attributed prompts.
- `bb multiplayer members [--json]` — List team profiles (`gorka`, `hank`, `sami`, plus custom members).
- `bb multiplayer add-member <slug> <name> [--role owner|member] [--color #rrggbb] [--projects proj1,proj2|*] [--json]` — Add or update a team member profile.
- `bb multiplayer sessions [--all] [--json]` — List bound device sessions.
- `bb multiplayer revoke-session <sessionId>` — Revoke a bound device session.

## Agent ON / OFF & Team Chat

- Each thread has a persisted **Agent: ON / OFF** switch in the thread header bar.
- When **Agent is OFF**, composer messages from teammates are saved and broadcast live to **Team Chat** without waking the AI agent. Mentioning `@agent` (or switching Agent back ON) wakes the AI agent with speaker attribution (`[Hank]: ...`).
- Every thread also includes a live **Team Chat** panel tab and thread-rail launcher for human-to-human chat with typing indicators and `@mentions`.

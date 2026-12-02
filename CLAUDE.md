# Gym Progress

Personal, single-user workout tracker for iPhone. Built as an installable PWA
(no Mac, no App Store, no backend). All data stays on the device.

## Stack
- React + TypeScript + Vite, `vite-plugin-pwa`
- IndexedDB via Dexie (all app data, including photos as Blobs)
- No server, no auth, no analytics. Static build deployed to GitHub Pages.
- One exception, approved for rest-timer notifications only: `push-server/`, a
  Cloudflare Worker on the **free plan** (no paid features, ever). It receives only a
  push subscription, a rest end time and the notification text, and deletes them once
  sent or cancelled. Never send workout data or anything else to it.

## Rules
- Mobile-first, iPhone Safari is the only target. Bottom tab bar, large touch targets.
- UI language: English (LTR). User-entered text is often Hebrew: use `dir="auto"`
  on text inputs and displayed notes/names.
- Logs are append-only history. Never mutate past sessions when templates change.
  One exception, asked for by the user: a finished session can be deleted outright
  (Delete session, after a confirmation). Runs, like body weights, can be edited or
  deleted (after a confirmation), also at the user's request. An exercise's logged sets
  can be relabelled kg ↔ lb ("Past sets were in lb", after a confirmation): only the
  `unit` field changes, never the numbers. Nothing else may delete or edit history.
- Weekly views are computed from logs, never stored as copies.
- Exercises are a global library; history and progress are keyed by `exerciseId`.
- Weights / Abs / Stretches are one generic workout implementation keyed by `kind`.
- Week = Sunday 00:00 to Saturday 23:59, Asia/Jerusalem.
- Weight in kg. `null` weight = bodyweight.
- Call `navigator.storage.persist()` on startup.
- Any schema change needs a Dexie version migration. Data loss is the worst possible bug.
- Never edit a released `db.version(n)` in `src/db/db.ts`. Add `n+1` with an upgrade
  function and a test that seeds the old version, opens the new one and checks nothing was lost.
- Schema changes: Dexie upgrade() only, never drop data; include a migration test from
  the previous schema and keep old backups importable.
- Keep dependencies minimal. Ask before adding one.
- Timers: derive remaining time from timestamps; never accumulate setInterval ticks.

## Docs
- Full spec and data model: `docs/spec.md` (read it before starting a new feature)

# Gym Progress — Spec

## Goal

Replace a weekly notes-app routine (copy last week's note, edit it) with an app
that keeps the full history: workouts, weights, body weight, progress photos,
runs, stretches and stats.

## Tabs

1. **Weights** (MVP)
2. **Abs** (MVP — same structure as Weights; exercises measured in reps or seconds, e.g. plank).
   Abs is its own workout/session even when done on the same day as weights.
   A "Core" circuit workout is added once on startup (`src/workouts/abs.ts`, `meta.coreSeeded`):
   to the active abs program, else in a new "Core" program; skipped if a Core workout exists.
   Hanging knee raise, ab wheel rollout, Pallof press (lb), cable crunch (lb), 3 rounds; the
   progression rule is in the first exercise's note (workouts have no note).
3. **Stretches** (Phase 6 — same structure, sets measured in seconds, per side where
   relevant, run with the guided timer)
4. **Runs** (Phase 8 — entered by hand after the run; see "Runs")
5. **Progress** — weekly view, body weight, photos (MVP); stats (Phase 7)

Five tabs is the iOS tab bar maximum. Settings (backup, etc.) lives behind an icon in Progress.
Weights, Abs and Stretches share one generic "workout" implementation, parameterized by `kind`.

## Weights

- List of workout templates by name (e.g. A1, B1, Legs 1), user-ordered.
- Tap a workout to expand its exercises. Each exercise shows its target
  (e.g. `3 × 5–8`) and last session's actual sets as the prefill.
- A session exists only after tapping **Start** (one open session per kind). Its sets
  start empty; last time's values are shown as **placeholders**, never saved by
  themselves. Ticking a set with empty fields copies the placeholder in (one tap to
  repeat last week). User edits weight/reps per set.
- **Finish** keeps only ticked sets (and the exercises that have some). A session with
  nothing ticked is discarded, never saved. A session left open for 12h is closed
  the same way (saved with its ticked sets, or discarded).
  Example entry: `Pull-up 3 × 5–8 | bodyweight — 8, 8, 5 | note`.
  Default: one weight applied to all sets, editable per set.
- **Rest time**: each exercise in a workout has a recommended rest (e.g. 90s, 3:00),
  shown next to the target. Editable from the template or inline during a session;
  either way it updates the template and carries over, like the exercise note.
  Each set row has a ✓; ticking it stores `doneAt` and starts a rest countdown (shared
  Timer) from the exercise's restSec (default 90s, also for today-only exercises).
  The countdown is derived from `doneAt`, so it survives a relaunch. Tapping it dismisses it.
- **Bodyweight exercises** (flag on the exercise): the weight is the added load,
  +10 belt = 10, assisted by 20 = −20, plain bodyweight = null (0 typed = null).
- **Units**: each exercise has a kg/lb unit (e.g. cable stacks in lb). Sets
  store the value and unit as entered; display/prefill/deltas convert to the
  exercise's current unit. Switching units never rewrites history.
  The toggle is in the exercise editor and in the exercise's ••• menu during a
  session. Shown rounded to 1 decimal, no trailing ".0" (a typed 1.25 stays).
  Accepting a placeholder from the other unit saves the rounded value shown.
  Stats volume ("Weights kg") sums across exercises, so it's always in kg.
  **Relabel**: the v2 upgrade marked every older set kg. When an exercise's logged sets
  are labelled with the other unit, its editor offers "Past sets were in lb" (or kg):
  after a confirmation, every logged set of that exercise gets that unit with its
  number unchanged, and the exercise switches to it. The only edit to logged sets
  besides deleting a session (asked for by the user).
- **Circuits**: no special feature. Rest 0 between moves, round rest on
  the last exercise; sets can be logged in any order. A set with rest 0 shows no
  rest timer (and asks for no rest alert), but ends the previous rest.
- **Exercise note**: persistent, carries over to following weeks until edited.
- **Session note**: belongs to that session only.
- Manage templates: add / rename / reorder / archive workouts and exercises.
  Archiving never deletes history.
- **Delete** (for things added by mistake) is offered only for what was never logged:
  an exercise slot no session came from, a workout never started (an open session
  counts), a program none of whose workouts was started. Always after a confirmation.
  Deleting a slot also deletes its library exercise if nothing else uses it; slots copied
  from a deleted one are re-pointed to its source, so prefill history stays linked.
  Deleting the active program makes the most recently archived one active again
  (undoes a mistaken "Start new program"). Anything with history can only be archived.
- **Delete session**: a finished session (a test, a mistake) can be deleted from its
  summary, after a confirmation: its exercises and sets are removed from history,
  weeks and stats; photos added after it stay, unlinked; a today-only library exercise
  only it used goes too. If the last backup holds it, it's recorded in
  `meta.deletedSinceBackup` so the next backup doesn't warn. Once a workout has no
  sessions left it can be deleted like one that was never started (and so its program).
- **Log past session** (e.g. the weeks before the app; a small link under the workout
  list): pick a workout and an earlier day; the session is dated that day (noon), with placeholders from the session before
  that day, no rest timer, and **Save** finishes it on that day (`finishedAt` =
  `startedAt`). `loggedAt` records when it was entered. Same one-open-session rule.

## Changing workouts

Exercises are a global library (`exercises`); workouts reference them. Progress
and history are tracked per exercise, so they survive any template change.

- **Edit in place** (change target, reorder, add/remove an exercise): affects
  future sessions only. Past logs keep what was actually done.
- **Swap an exercise** (e.g. barbell row → cable row): archive the old slot, add the
  new one. History of both exercises stays intact.
- **New program** (e.g. a new split every few weeks): a program groups workouts.
  "Start new program" clones the current one (exercises, targets, notes) for editing;
  the old program is archived and still browsable. One active program per kind.
- **Today-only change** (machine taken): in a session, swap or add an exercise
  without touching the template.
- **Prefill rule** (placeholders): last log of that workoutExercise (same exercise in the
  same workout, following `clonedFromId` back through "Start new program" copies);
  fallback to the last log of that exercise in any workout; else empty. The same exercise
  in different workouts is tracked separately (e.g. heavy vs light bench).

## Timer (shared)

One Timer component, used by the Weights/Abs rest timer and the Stretches guided mode.

- Visual only: no sound (must not interrupt the user's music), no vibration
  (unsupported in iOS web apps). Last 3s of a countdown = full-screen color change,
  readable from the floor.
- Time is computed from timestamps (startedAt + duration), never by counting ticks,
  so it stays correct after backgrounding.
- Screen Wake Lock while running; re-acquire on visibilitychange. Installed PWAs need
  iOS 18.4+; if unsupported, show a "keep screen on" hint.
- Runs only while the app is open (iOS web apps can't schedule local notifications).
- **Rest-over notification** (optional, Settings → Rest alerts): if the app goes to
  the background during a rest, it asks `push-server/` (Cloudflare Worker, free plan)
  for a Web Push at the rest's end time; coming back cancels it. The server gets only
  the push subscription, end time and text. iOS can't remove a notification that was
  already shown, so one that fired stays until tapped (tapping opens the app).

## Stretches

- Same workouts/sessions as Weights, kind 'stretches'. Always its own session, even
  right after lifting. A live Weights session's summary offers "Start stretches" for
  3 hours after it finished (the active program's workouts with timed holds, so not the
  monthly check), or "Resume stretches" when one is open. No rest timer and no weight
  column for stretches.
- Exercises can be `perSide` (a checkbox on the exercise, any kind): target seconds apply
  to each side, logs record the side, prefill matches on side and set number. Each set is
  an L row then an R row (`setIndex` 0 = L1, 1 = R1, ...); + Set / − Set add or remove
  both sides. Shown as `1L`, `1R` and summarized `L 50s, 50s · R 45s, 50s`.
- Default target: 2 sets × 50s per side (~10 min per muscle per week at 6 sessions;
  evidence: gains plateau ~4 min/session, ~10 min/week per muscle).
- Guided mode (`#/stretches/guided/<session>`, full screen; Start on a stretches workout
  with timed holds opens it): hold → switch-sides pause (sideSwitchSec, default 5s,
  Settings → Stretches) → next set → next exercise, advancing on its own. The pause comes
  before every hold ("Get ready", "Switch sides", "Next stretch"; tap to start now).
  Controls: pause, skip, +10s, back. Shows stretch, side, set, exercise note, and next up.
  Reps drills and cm measurements are a "done" step, no countdown.
  A hold lasts what was typed into the set, else last time's value, else the target.
- Each finished hold ticks its set right away with the seconds actually held (+10s
  included) at the moment it ended, so progress is in the database. Only the running
  phase (step, start time, pauses) is kept in localStorage, as timestamps, so the time
  left survives a relaunch, and a phase that ended in the background is caught up from
  when it ended. Back unticks the previous step and redoes it; skipped steps are not
  logged (the end screen offers to do them).
- Stop pauses and asks: save what's done (a partial session), keep it open for later
  (the session list, with "Continue guided"), or discard. Last 3s of a countdown turn the
  screen orange, like the rest Timer.
- Starter routine: when the Stretches tab is empty, show "Add starter routine".
  Adds a "Post-lift" program: hamstrings, hip flexor/quad (kneeling lunge),
  glutes (figure-4), calves (all per side), chest (doorway), lats (overhead). ~17 min.
- Flexibility check: also added by the starter button, a "Monthly check" workout
  with exercises measured in cm: toe touch, knee-to-wall (per side), kneeling
  lunge to wall (per side). The weekly view nudges when the last check is ≥4 weeks old.
  cm can be negative (toe touch short of the toes; a +/− button, as the iOS number pad
  has no minus). Bigger = better: the weekly view compares the best cm, not a sum.
  It's logged in the session list (or guided, as "done" steps).
- No range-of-motion metric for now; use exercise note + progress photos.

## Runs (Phase 8)

- Entered by hand after the run (from a watch or another app): distance (km), time,
  date (up to today), optional note (`dir="auto"`). No GPS or in-app stopwatch: a web
  app on iPhone can't track location with the screen locked.
- Time accepts `mm:ss`, `h:mm:ss`, plain minutes (`25`), or digits packed like a clock
  (`2745` = 27:45, `10512` = 1:05:12), since the iPhone number pad has no colon.
- Pace (min/km) is derived, never stored. Several runs a day are allowed.
- The tab (`#/runs`) shows this week's km and run count, a **Log run** button and the
  history, newest first. Tapping a run edits it; runs can be edited or deleted (after
  a confirmation), like body weights: the user chose this over append-only.
- `enteredAt` is set on every save, so a backfilled run makes the weekly backup due.
  Deleting a run the last backup holds is noted in `meta.deletedSinceBackup`.
- Weekly view: runs count in the week of their `date`; the card says "2 runs, 12.5 km"
  and the week lists them. Stats: runs count toward consistency (their own series),
  and a **Runs** section has km / runs / average pace for the range, weekly km bars
  and a pace-per-run line (faster is higher).

## Progress

- **Body weight**: one entry per week (Sun–Sat), any date up to today, kg. Saving
  another entry in a week that has one replaces it (the sheet says so first). Entries
  can be edited or deleted (after a confirmation).
- **Photos**: attach after a workout or standalone. Picked from library/camera via
  `<input type="file" accept="image/*" multiple>`, resized client-side (1600px long edge,
  JPEG 0.8) plus a 480px thumbnail, one photo at a time. Stored in IndexedDB, never
  written to the camera roll. The date defaults to the photo's own EXIF capture date
  (`src/lib/exif.ts`; else the file date, else now) and can be changed before saving.
  Finishing a live Weights session lands on its summary, which offers "Add progress
  photo" (linked by `sessionId`). Photos can be deleted (after a confirmation).
  Side-by-side compare of any two photos (older on the left, with that week's body weight).
  Compare shows the linked session's workout (e.g. 'After A1 · Weights'). A standalone
  photo can be linked to a session finished the same day ("Link to today's A1", on by
  default; Weights first, then Abs, then Stretches). A saved unlinked photo's screen offers
  "Link to A1" for each Weights workout finished the day it was taken (for photos added
  before linking existed); only the photo's `sessionId` changes.
- **Weekly view**: one card per week (Sun–Sat): sessions done, per-exercise
  changes vs previous week, compared per workoutExercise (not across workouts), body
  weight delta, photos. Computed, not stored
  (`src/progress/weeks.ts`). Weeks with no session, run, body weight or photo are skipped;
  the current week is always shown once there's any data. Tapping a card opens the
  week (`#/progress/week/<Sunday>`).
  - Sessions count in the week they started; only finished ones.
  - Per workoutExercise (following `clonedFromId` back like prefill; not by `exerciseId`,
    so A1's bench is compared with the last A1 bench only): the week's best session of it (heaviest set, then
    total reps/seconds) is compared with the best of the **last earlier week it was
    done** (not only the week right before; the card says "vs week of …" then).
    Heavier top set → `+2.5 kg`; same top set → total reps/seconds change; else `=`;
    never done before → `new`. Bodyweight: `null` counts as 0 added load.
    Today-only exercises (`workoutExerciseId` null) are listed but not compared.
  - Body weight: that week's entry and its change vs the previous entry.
  - Photos: in the week they were **taken** (`takenAt`), not when they were added.
  - Runs: in the week of their `date`, with the week's total km.

## Stats (Phase 7)

- A **Weeks / Stats** switch at the top of Progress (`#/progress`, `#/progress/stats`).
  Computed from the logs every time (`src/progress/stats.ts`), never stored; finished
  sessions only. Charts use Chart.js (approved dependency, tree-shaken to line + bar),
  in a lazily loaded chunk. Colors follow light/dark; one categorical color per kind.
- One range for the whole page: 3M / 6M / 1Y / All (default 6M, remembered per device).
- **Consistency**: week streak (weeks in a row with any session or run; an empty current week
  doesn't break it yet), sessions + runs this week, average per week in the range, best
  streak; stacked bars of sessions per week by kind plus runs, empty weeks shown.
- **Weekly volume**: Sets (stacked by kind; a per-side L + R set counts once) /
  Weights kg (weight × reps of Weights sets with a positive load; bodyweight lifts left
  out) / Stretch min (seconds held in Stretches, both sides).
- **Exercise**: pick any exercise with history (grouped by kind, last done first).
  One point per session: weighted lift → top set (heaviest, ties to more reps), with
  an **Est. 1RM** toggle (Epley `kg × (1 + reps/30)`, a single = its weight; best set
  of the session); bodyweight lift → added load once any set had one, else best reps;
  seconds → longest hold; cm → best cm. Tapping a point shows the session's sets.
  **Personal records** (all time, each links to its session): heaviest set / most added
  load, best est. 1RM, most volume (kg × reps), most reps in a set; most reps in a set /
  session; longest hold / most time in a session; best cm.
- **Body weight**: line chart of the entries, latest and change over the range.

## Backup (MVP, required)

- Export: one file, always named `gym-progress-backup.zip`, shared via the iOS share sheet
  (`navigator.share` with files) so it can be saved to iCloud Drive / Files; a plain
  download where file sharing isn't supported. It counts as backed up (`meta.lastBackupAt`,
  `meta.lastBackupCounts`) only once the share completes.
- The app can't see or delete saved files. The fixed name makes iOS ask "Replace" /
  "Keep Both" when saving to the same folder. If a backup has fewer history rows
  (sessions, sets, body weights, photos, runs) than the last saved one, the app warns
  first and says to choose Keep Both, so a phone that lost data can't overwrite the last
  good backup. Rows the user deleted on purpose (a photo or body weight) that the last
  backup holds are recorded in `meta.deletedSinceBackup` and don't trigger the warning.
- Format: an uncompressed zip (hand-written, `src/lib/zip.ts`, no dependency) with
  `backup.json` (`format`, `formatVersion`, `schemaVersion` = `db.verno`, `exportedAt`,
  every table's rows) plus one file per Blob field under `files/<table>/` (photos,
  thumbnails), referenced from the row as `{ "$blob": path, "type": mime }`.
- Import (Settings → Restore): the whole file is checked first (format, versions, keys,
  every file's CRC), then all tables are replaced in one transaction, with confirmation.
  Backups from a newer app are refused. Older schema versions must be upgraded on import
  the same way `db.ts` upgrades the database.
- iOS can't save a file without a tap, so backups can't be fully automatic. On the first
  open after a week closes (Saturday 23:59) with data not yet in a backup (counted from when it was entered, so backfilled
  sessions, photos and body weights count), a banner offers
  a one-tap backup ("Later" hides it until the next launch). It shows the closed
  week's summary line and opens that week when tapped. Settings shows "last backup: N days ago".
- Photos live only in the app's storage (IndexedDB) and in backups; a web app can't keep
  a reference to a photo in the iPhone library.

## Data model (Dexie)

```
programs:         id, name, kind ('weights'|'abs'|'stretches'), active, createdAt, archivedAt?
workouts:         id, programId, name, order, archived
exercises:        id, name, measure ('reps'|'seconds'|'cm'), perSide (default false), bodyweight?,
                  weightUnit ('kg'|'lb'), archived     (global library)
workoutExercises: id, workoutId, exerciseId, order, targetSets, repMin?, repMax?,
                  targetSeconds?, restSec?, note, archived, clonedFromId?
sessions:         id, workoutId, startedAt, finishedAt? (unset = in progress), note,
                  loggedAt? (only on a past session entered later)
sessionExercises: id, sessionId, exerciseId, workoutExerciseId (null = today-only),
                  exerciseName, order, targetSets?, repMin?, repMax?, targetSeconds?,
                  restSec?, note
setLogs:          id, sessionExerciseId, sessionId, exerciseId, setIndex,
                  weight (null = bodyweight), unit ('kg'|'lb'), reps?, seconds?, cm?,
                  side ('L'|'R', null = not per side),
                  doneAt? (tick time; only unticked while the session is open)
bodyWeights:      id, date, kg, enteredAt? (when last saved)
photos:           id, takenAt, sessionId?, blob, thumb, enteredAt? (when added)
runs:             id, date, distanceKm, durationSec, note, enteredAt? (when last saved)
meta:             key, value   (lastBackupAt, sideSwitchSec, ...)
```

- **History snapshots**: starting a session copies each template slot (name, order,
  target, rest, exercise note) into `sessionExercises`, and its `setLogs` point there.
  Renames and template edits never rewrite history. Editing rest or the note during a
  session updates both the template and that session's copy.
- **IDs** are UUID strings. **Moments in time** (`createdAt`, `startedAt`, `finishedAt`,
  `takenAt`, ...) are epoch ms. **Calendar dates** (`bodyWeights.date`, `runs.date`) are
  `'YYYY-MM-DD'` in Asia/Jerusalem.
- IndexedDB can't index booleans, so `active`, `archived` and `perSide` are filtered in memory.
- The schema version is Dexie's own (`db.verno`), not a `meta` key. `meta` settings
  fall back to their defaults when unset.
- Schema and version history: `src/db/db.ts`. v2 (weight units) copied every
  `setLogs.weightKg` to `weight` with `unit: 'kg'` and set `weightUnit: 'kg'` on every
  exercise. The same row upgrades (`src/db/migrations.ts`) run on import of an older backup.

## Phases

1. Scaffold PWA, Dexie schema, deploy to GitHub Pages, install on iPhone.
2. Weights + Abs: programs/templates CRUD, session logging with prefill, both note
   types, today-only swaps, start new program, rest timer (shared Timer component).
3. Backup export/import.
4. Body weight + photos.
5. Weekly view.
6. Stretches (guided timer, per-side, starter routine, monthly flexibility check).
   Runs was postponed to Phase 8.
7. Stats page.
8. Runs (manual entry; in the weekly view and stats).

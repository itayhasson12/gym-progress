import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import type { Exercise, Workout } from '../db/types';
import {
  addSet,
  addSlot,
  addTodayOnly,
  addWorkout,
  archiveSlot,
  canDeleteProgram,
  canDeleteWorkout,
  deleteProgram,
  deleteSlot,
  deleteWorkout,
  closeStaleSessions,
  createExercise,
  createProgram,
  deleteFinishedSession,
  discardSession,
  finishSession,
  getActiveProgram,
  getOpenSession,
  listSlots,
  listWorkouts,
  loadSessionView,
  moveWorkout,
  placeholderFor,
  previousSets,
  removeFromSession,
  setAmount,
  setWeight,
  STALE_SESSION_MS,
  startNewProgram,
  startSession,
  swapTodayOnly,
  tickSet,
  untickSet,
  updateSessionExercise,
  updateSlot,
} from './repo';

const T = 1_764_000_000_000;
const HOUR = 3_600_000;

let db: GymDb;
let dbName: string;

beforeEach(async () => {
  dbName = `test-${newId()}`;
  db = createDb(dbName);
  await db.open();
});

afterEach(async () => {
  db.close();
  await Dexie.delete(dbName);
});

async function setup() {
  const program = await createProgram(db, 'weights', 'Upper / Lower', T);
  const workout = await addWorkout(db, program.id, 'A1');
  const bench = await createExercise(db, { name: 'Bench press', measure: 'reps', bodyweight: false });
  const pullUp = await createExercise(db, { name: 'מתח', measure: 'reps', bodyweight: true });
  const benchSlot = await addSlot(db, workout.id, bench.id, {
    targetSets: 3,
    repMin: 5,
    repMax: 8,
    restSec: 180,
    note: 'Pause at the bottom',
  });
  const pullSlot = await addSlot(db, workout.id, pullUp.id, { targetSets: 2, repMin: 5, repMax: 8, note: '' });
  return { program, workout, bench, pullUp, benchSlot, pullSlot };
}

/** Starts a session and ticks every set of every exercise with the given values. */
async function doSession(
  workout: Workout,
  at: number,
  values: Map<string, { weight: number | null; reps: number }[]>,
) {
  const session = await startSession(db, workout.id, at);
  const view = (await loadSessionView(db, session.id))!;
  for (const ex of view.exercises) {
    const wanted = values.get(ex.se.exerciseId) ?? [];
    for (const [i, set] of ex.sets.entries()) {
      const v = wanted[i];
      if (!v) continue;
      await setWeight(db, set.id, v.weight);
      await setAmount(db, set.id, 'reps', v.reps);
      expect(await tickSet(db, set.id, undefined, at + i)).toBe(true);
    }
  }
  expect(await finishSession(db, session.id, at + HOUR)).toBe('saved');
  return session;
}

describe('programs', () => {
  it('allows one active program per kind, but one per kind is independent', async () => {
    await createProgram(db, 'weights', 'P1', T);
    await expect(createProgram(db, 'weights', 'P2', T)).rejects.toThrow();
    await createProgram(db, 'abs', 'Abs', T);
    expect((await getActiveProgram(db, 'abs'))?.name).toBe('Abs');
  });

  it('start new program copies workouts and slots and archives the old one', async () => {
    const { program, workout, benchSlot } = await setup();
    const archivedSlotWorkout = await addWorkout(db, program.id, 'Old');
    await db.workouts.update(archivedSlotWorkout.id, { archived: true });

    const next = await startNewProgram(db, program.id, 'Block 2', T + 1);

    const old = await db.programs.get(program.id);
    expect(old?.active).toBe(false);
    expect(old?.archivedAt).toBe(T + 1);
    expect((await getActiveProgram(db, 'weights'))?.id).toBe(next.id);

    const workouts = await listWorkouts(db, next.id);
    expect(workouts.map((w) => w.name)).toEqual(['A1']);
    const slots = await listSlots(db, workouts[0]!.id);
    expect(slots).toHaveLength(2);
    expect(slots[0]).toMatchObject({ targetSets: 3, repMin: 5, repMax: 8, restSec: 180, note: 'Pause at the bottom' });
    expect(slots[0]!.clonedFromId).toBe(benchSlot.id);
    // The old program is untouched.
    expect(await listSlots(db, workout.id)).toHaveLength(2);
  });

  it('reorders workouts', async () => {
    const program = await createProgram(db, 'weights', 'P', T);
    const a = await addWorkout(db, program.id, 'A');
    await addWorkout(db, program.id, 'B');
    await moveWorkout(db, a.id, 1);
    expect((await listWorkouts(db, program.id)).map((w) => w.name)).toEqual(['B', 'A']);
    await moveWorkout(db, a.id, 1); // already last: no-op
    expect((await listWorkouts(db, program.id)).map((w) => w.name)).toEqual(['B', 'A']);
  });

  it('updateSlot clears optional fields that were removed', async () => {
    const { benchSlot } = await setup();
    await updateSlot(db, benchSlot.id, { targetSets: 4, repMin: 6, note: 'x' });
    const slot = await db.workoutExercises.get(benchSlot.id);
    expect(slot).toMatchObject({ targetSets: 4, repMin: 6, note: 'x' });
    expect(slot && 'repMax' in slot).toBe(false);
    expect(slot && 'restSec' in slot).toBe(false);
  });
});

describe('sessions', () => {
  it('snapshots the template and creates empty sets', async () => {
    const { workout, benchSlot } = await setup();
    const session = await startSession(db, workout.id, T);
    const view = (await loadSessionView(db, session.id))!;
    expect(view.exercises.map((e) => e.se.exerciseName)).toEqual(['Bench press', 'מתח']);
    expect(view.exercises[0]!.se).toMatchObject({ workoutExerciseId: benchSlot.id, restSec: 180, note: 'Pause at the bottom' });
    expect(view.exercises[0]!.sets).toHaveLength(3);
    expect(view.exercises[1]!.sets).toHaveLength(2);
    for (const set of view.exercises[0]!.sets) {
      expect(set.weight).toBeNull();
      expect(set.reps).toBeUndefined();
      expect(set.doneAt).toBeUndefined();
    }
    // Template edits after the start don't touch the session.
    await updateSlot(db, benchSlot.id, { targetSets: 5, note: 'changed' });
    expect((await loadSessionView(db, session.id))!.exercises[0]!.se.note).toBe('Pause at the bottom');
  });

  it('allows only one open session per kind', async () => {
    const { workout } = await setup();
    await startSession(db, workout.id, T);
    await expect(startSession(db, workout.id, T)).rejects.toThrow();
    expect(await getOpenSession(db, 'weights')).not.toBeNull();
    expect(await getOpenSession(db, 'abs')).toBeNull();
  });

  it('finishing keeps only ticked sets and drops exercises with none', async () => {
    const { workout, bench } = await setup();
    const session = await startSession(db, workout.id, T);
    const view = (await loadSessionView(db, session.id))!;
    const benchSets = view.exercises[0]!.sets;
    await setWeight(db, benchSets[0]!.id, 60);
    await setAmount(db, benchSets[0]!.id, 'reps', 8);
    await tickSet(db, benchSets[0]!.id, undefined, T + 1);
    await setAmount(db, benchSets[1]!.id, 'reps', 8); // filled in but never ticked

    expect(await finishSession(db, session.id, T + HOUR)).toBe('saved');

    const after = (await loadSessionView(db, session.id))!;
    expect(after.session.finishedAt).toBe(T + HOUR);
    expect(after.exercises).toHaveLength(1);
    expect(after.exercises[0]!.se.exerciseId).toBe(bench.id);
    expect(after.exercises[0]!.sets).toHaveLength(1);
    expect(after.exercises[0]!.sets[0]).toMatchObject({ weight: 60, reps: 8, setIndex: 0, doneAt: T + 1 });
  });

  it('a session with nothing ticked is discarded, not saved', async () => {
    const { workout } = await setup();
    const session = await startSession(db, workout.id, T);
    const view = (await loadSessionView(db, session.id))!;
    await setAmount(db, view.exercises[0]!.sets[0]!.id, 'reps', 8);
    expect(await finishSession(db, session.id, T + HOUR)).toBe('discarded');
    expect(await db.sessions.count()).toBe(0);
    expect(await db.sessionExercises.count()).toBe(0);
    expect(await db.setLogs.count()).toBe(0);
  });

  it('finished sessions cannot be changed or discarded', async () => {
    const { workout, bench } = await setup();
    const session = await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 8 }]]]));
    const set = (await db.setLogs.where('sessionId').equals(session.id).first())!;
    await expect(setWeight(db, set.id, 100)).rejects.toThrow();
    await expect(untickSet(db, set.id)).rejects.toThrow();
    await expect(discardSession(db, session.id)).rejects.toThrow();
    expect((await db.setLogs.get(set.id))?.weight).toBe(60);
  });

  it('deletes a finished session on request; photos stay, the workout becomes deletable', async () => {
    const { workout, bench, pullUp } = await setup();
    const keep = await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 8 }]]]));
    const mistake = await doSession(workout, T + 24 * HOUR, new Map([[bench.id, [{ weight: 100, reps: 1 }]], [pullUp.id, [{ weight: null, reps: 5 }]]]));
    await db.photos.add({ id: 'ph', takenAt: T, sessionId: mistake.id, blob: new Blob(), thumb: new Blob() });

    await expect(deleteFinishedSession(db, (await startSession(db, workout.id, T + 48 * HOUR)).id)).rejects.toThrow();
    await discardSession(db, (await getOpenSession(db, 'weights'))!.id);

    await deleteFinishedSession(db, mistake.id);
    expect(await db.sessions.get(mistake.id)).toBeUndefined();
    expect(await db.sessionExercises.where('sessionId').equals(mistake.id).count()).toBe(0);
    expect(await db.setLogs.where('sessionId').equals(mistake.id).count()).toBe(0);
    expect(await db.setLogs.where('sessionId').equals(keep.id).count()).toBe(1);
    expect((await db.photos.get('ph'))?.sessionId).toBeUndefined();
    // Library exercises with slots stay.
    expect(await db.exercises.get(pullUp.id)).toBeDefined();
    // Nothing was backed up yet, so nothing to note.
    expect(await db.meta.get('deletedSinceBackup')).toBeUndefined();

    expect(await canDeleteWorkout(db, workout.id)).toBe(false);
    await deleteFinishedSession(db, keep.id);
    expect(await canDeleteWorkout(db, workout.id)).toBe(true);
  });

  it('notes deleted sessions that the last backup holds', async () => {
    const { workout, bench } = await setup();
    const before = await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 8 }, { weight: 60, reps: 8 }]]]));
    await db.meta.put({ key: 'lastBackupAt', value: T + 10 * HOUR });
    const after = await doSession(workout, T + 24 * HOUR, new Map([[bench.id, [{ weight: 60, reps: 8 }]]]));
    await deleteFinishedSession(db, after.id);
    expect(await db.meta.get('deletedSinceBackup')).toBeUndefined();
    await deleteFinishedSession(db, before.id);
    expect((await db.meta.get('deletedSinceBackup'))?.value).toEqual({ sessions: 1, setLogs: 2 });
  });

  it('closes stale open sessions: saved if something was ticked, else discarded', async () => {
    const { workout, bench } = await setup();
    const absProgram = await createProgram(db, 'abs', 'Abs', T);
    const absWorkout = await addWorkout(db, absProgram.id, 'Core');
    await addSlot(db, absWorkout.id, bench.id, { targetSets: 1, note: '' });

    const done = await startSession(db, workout.id, T);
    const doneSet = (await loadSessionView(db, done.id))!.exercises[0]!.sets[0]!;
    await setAmount(db, doneSet.id, 'reps', 5);
    await tickSet(db, doneSet.id, undefined, T + 10);
    const empty = await startSession(db, absWorkout.id, T);

    await closeStaleSessions(db, T + STALE_SESSION_MS - 1);
    expect(await db.sessions.count()).toBe(2); // not stale yet

    await closeStaleSessions(db, T + 10 + STALE_SESSION_MS);
    expect((await db.sessions.get(done.id))?.finishedAt).toBe(T + 10);
    expect(await db.sessions.get(empty.id)).toBeUndefined();
  });
});

describe('sets', () => {
  it('a weight change carries to later unticked sets with the same weight', async () => {
    const { workout } = await setup();
    const session = await startSession(db, workout.id, T);
    const [s0, s1, s2] = (await loadSessionView(db, session.id))!.exercises[0]!.sets;
    await setWeight(db, s0!.id, 60); // all were empty
    expect((await db.setLogs.bulkGet([s0!.id, s1!.id, s2!.id])).map((s) => s?.weight)).toEqual([60, 60, 60]);
    await setWeight(db, s2!.id, 55); // a drop on the last set only
    await setWeight(db, s0!.id, 62.5);
    expect((await db.setLogs.bulkGet([s0!.id, s1!.id, s2!.id])).map((s) => s?.weight)).toEqual([62.5, 62.5, 55]);
  });

  it('ticking fills empty fields from the placeholder; added load 0 = bodyweight', async () => {
    const { workout, pullUp } = await setup();
    const session = await startSession(db, workout.id, T);
    const [p0, p1] = (await loadSessionView(db, session.id))!.exercises[1]!.sets;
    expect(pullUp.bodyweight).toBe(true);

    expect(await tickSet(db, p0!.id, undefined, T)).toBe(false); // nothing to log
    expect(await tickSet(db, p0!.id, { weight: 10, unit: 'kg', reps: 8 }, T)).toBe(true);
    expect(await db.setLogs.get(p0!.id)).toMatchObject({ weight: 10, reps: 8, doneAt: T });

    await setWeight(db, p1!.id, 0);
    await tickSet(db, p1!.id, { weight: 10, unit: 'kg', reps: 6 }, T);
    expect(await db.setLogs.get(p1!.id)).toMatchObject({ weight: null, reps: 6 });

    await untickSet(db, p1!.id);
    expect((await db.setLogs.get(p1!.id))?.doneAt).toBeUndefined();
    await setAmount(db, p1!.id, 'reps', undefined);
    expect((await db.setLogs.get(p1!.id))?.reps).toBeUndefined();
  });

  it('adds a set carrying the last weight', async () => {
    const { workout } = await setup();
    const session = await startSession(db, workout.id, T);
    const ex = (await loadSessionView(db, session.id))!.exercises[0]!;
    await setWeight(db, ex.sets[0]!.id, 70);
    await addSet(db, ex.se.id);
    const sets = (await loadSessionView(db, session.id))!.exercises[0]!.sets;
    expect(sets.map((s) => [s.setIndex, s.weight])).toEqual([[0, 70], [1, 70], [2, 70], [3, 70]]);
  });
});

describe('previous sets (placeholders)', () => {
  it('uses the last finished session of the same slot', async () => {
    const { workout, bench, benchSlot } = await setup();
    await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 8 }, { weight: 60, reps: 7 }]]]));
    await doSession(workout, T + 7 * 24 * HOUR, new Map([[bench.id, [{ weight: 62.5, reps: 8 }]]]));

    const prev = await previousSets(db, { workoutExerciseId: benchSlot.id, exerciseId: bench.id });
    expect(prev?.startedAt).toBe(T + 7 * 24 * HOUR);
    expect(prev?.sets.map((s) => s.weight)).toEqual([62.5]);
    // Set 3 falls back to last time's final set.
    expect(placeholderFor(prev, 2)?.weight).toBe(62.5);
    expect(placeholderFor(null, 0)).toBeUndefined();
  });

  it('ignores the open session itself and is empty with no history', async () => {
    const { workout, benchSlot, bench } = await setup();
    const session = await startSession(db, workout.id, T);
    const set = (await loadSessionView(db, session.id))!.exercises[0]!.sets[0]!;
    await setAmount(db, set.id, 'reps', 5);
    await tickSet(db, set.id, undefined, T);
    expect(await previousSets(db, { workoutExerciseId: benchSlot.id, exerciseId: bench.id }, session.id)).toBeNull();
    expect(await previousSets(db, { workoutExerciseId: benchSlot.id, exerciseId: bench.id })).toBeNull();
  });

  it('prefers the same slot when an exercise is in two workouts', async () => {
    const { program, workout, bench } = await setup();
    const b1 = await addWorkout(db, program.id, 'B1');
    const lightSlot = await addSlot(db, b1.id, bench.id, { targetSets: 1, note: '' });
    await doSession(workout, T, new Map([[bench.id, [{ weight: 80, reps: 5 }]]]));
    await doSession(b1, T + HOUR * 2, new Map([[bench.id, [{ weight: 50, reps: 12 }]]]));

    const heavy = await listSlots(db, workout.id);
    expect((await previousSets(db, { workoutExerciseId: heavy[0]!.id, exerciseId: bench.id }))?.sets[0]?.weight).toBe(80);
    expect((await previousSets(db, { workoutExerciseId: lightSlot.id, exerciseId: bench.id }))?.sets[0]?.weight).toBe(50);
  });

  it('prefills A1 bench and B1 bench independently in a real session', async () => {
    const { program, workout: a1, bench, benchSlot } = await setup();
    const b1 = await addWorkout(db, program.id, 'B1');
    await addSlot(db, b1.id, bench.id, { targetSets: 3, repMin: 10, repMax: 12, note: '' });
    const DAY = 24 * HOUR;
    const benchPlaceholders = async (workoutId: string, at: number) => {
      const session = await startSession(db, workoutId, at);
      const ex = (await loadSessionView(db, session.id))!.exercises.find((e) => e.se.exerciseId === bench.id)!;
      const result = [0, 1, 2].map((n) => {
        const p = placeholderFor(ex.previous, n);
        return p && [p.weight, p.reps];
      });
      await discardSession(db, session.id);
      return result;
    };

    // B1 has no history of its own yet: falls back to A1's bench.
    await doSession(a1, T, new Map([[bench.id, [{ weight: 80, reps: 5 }, { weight: 80, reps: 5 }, { weight: 80, reps: 4 }]]]));
    expect(await benchPlaceholders(b1.id, T + DAY)).toEqual([[80, 5], [80, 5], [80, 4]]);

    // Once B1 has its own, each workout prefills from its own last bench, whichever came last.
    await doSession(b1, T + 2 * DAY, new Map([[bench.id, [{ weight: 50, reps: 12 }, { weight: 50, reps: 11 }, { weight: 50, reps: 10 }]]]));
    expect(await benchPlaceholders(a1.id, T + 3 * DAY)).toEqual([[80, 5], [80, 5], [80, 4]]);
    await doSession(a1, T + 7 * DAY, new Map([[bench.id, [{ weight: 82.5, reps: 5 }, { weight: 82.5, reps: 5 }, { weight: 82.5, reps: 5 }]]]));
    expect(await benchPlaceholders(b1.id, T + 8 * DAY)).toEqual([[50, 12], [50, 11], [50, 10]]);
    expect(await benchPlaceholders(a1.id, T + 8 * DAY)).toEqual([[82.5, 5], [82.5, 5], [82.5, 5]]);
    expect((await previousSets(db, { workoutExerciseId: benchSlot.id, exerciseId: bench.id }))?.sets[0]?.weight).toBe(82.5);
  });

  it('follows a slot across "Start new program", else falls back to the exercise anywhere', async () => {
    const { program, workout, bench, pullUp } = await setup();
    await doSession(workout, T, new Map([[bench.id, [{ weight: 80, reps: 5 }]], [pullUp.id, [{ weight: 10, reps: 6 }]]]));

    const next = await startNewProgram(db, program.id, 'Block 2', T + HOUR);
    const newWorkout = (await listWorkouts(db, next.id))[0]!;
    const [newBench] = await listSlots(db, newWorkout.id);
    expect((await previousSets(db, { workoutExerciseId: newBench!.id, exerciseId: bench.id }))?.sets[0]?.weight).toBe(80);

    // A brand-new slot for pull-ups (no lineage) falls back to the exercise's last log.
    const fresh = await addSlot(db, newWorkout.id, pullUp.id, { targetSets: 1, note: '' });
    expect((await previousSets(db, { workoutExerciseId: fresh.id, exerciseId: pullUp.id }))?.sets[0]?.weight).toBe(10);
  });
});

describe('in-session changes', () => {
  it('rest and note edits update the session copy and the template', async () => {
    const { workout, benchSlot } = await setup();
    const session = await startSession(db, workout.id, T);
    const se = (await loadSessionView(db, session.id))!.exercises[0]!.se;
    await updateSessionExercise(db, se.id, { restSec: 150, note: 'Use the flat bench' });
    expect(await db.sessionExercises.get(se.id)).toMatchObject({ restSec: 150, note: 'Use the flat bench' });
    expect(await db.workoutExercises.get(benchSlot.id)).toMatchObject({ restSec: 150, note: 'Use the flat bench' });
  });

  it('today-only swap and add leave the template alone', async () => {
    const { workout, bench } = await setup();
    const cableRow: Exercise = await createExercise(db, { name: 'Cable row', measure: 'reps', bodyweight: false });
    const session = await startSession(db, workout.id, T);
    const benchSe = (await loadSessionView(db, session.id))!.exercises[0]!.se;

    await swapTodayOnly(db, benchSe.id, cableRow.id);
    let view = (await loadSessionView(db, session.id))!;
    expect(view.exercises.map((e) => e.se.exerciseName)).toEqual(['Cable row', 'מתח']);
    expect(view.exercises[0]!.se).toMatchObject({ workoutExerciseId: null, targetSets: 3, repMin: 5, repMax: 8, restSec: 180 });
    expect(view.exercises[0]!.sets).toHaveLength(3);

    await addTodayOnly(db, session.id, bench.id);
    view = (await loadSessionView(db, session.id))!;
    expect(view.exercises.map((e) => e.se.exerciseName)).toEqual(['Cable row', 'מתח', 'Bench press']);
    expect(view.exercises[2]!.sets).toHaveLength(3); // default with no history

    await removeFromSession(db, view.exercises[2]!.se.id);
    expect((await loadSessionView(db, session.id))!.exercises).toHaveLength(2);

    // Template unchanged.
    expect((await listSlots(db, workout.id)).map((s) => s.exerciseId)).toEqual([bench.id, view.exercises[1]!.se.exerciseId]);
  });

  it('swapping an exercise with ticked sets keeps it and inserts the new one after', async () => {
    const { workout } = await setup();
    const cableRow = await createExercise(db, { name: 'Cable row', measure: 'reps', bodyweight: false });
    const session = await startSession(db, workout.id, T);
    const ex = (await loadSessionView(db, session.id))!.exercises[0]!;
    await tickSet(db, ex.sets[0]!.id, { weight: 60, unit: 'kg', reps: 5 }, T);
    await expect(removeFromSession(db, ex.se.id)).rejects.toThrow();

    await swapTodayOnly(db, ex.se.id, cableRow.id);
    const names = (await loadSessionView(db, session.id))!.exercises.map((e) => e.se.exerciseName);
    expect(names).toEqual(['Bench press', 'Cable row', 'מתח']);
  });

  it('archiving a template slot keeps its history', async () => {
    const { workout, bench, benchSlot } = await setup();
    const session = await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 8 }]]]));
    await archiveSlot(db, benchSlot.id);
    expect((await listSlots(db, workout.id)).map((s) => s.id)).not.toContain(benchSlot.id);
    expect((await loadSessionView(db, session.id))!.exercises[0]!.sets[0]!.weight).toBe(60);
  });
});

describe('past sessions (logged later)', () => {
  const DAY = 24 * HOUR;

  it('is dated on its day, uses the sessions before it for placeholders, and saves on that day', async () => {
    const { workout, bench } = await setup();
    const now = T + 30 * DAY;
    // Live sessions 20 and 10 days ago.
    await doSession(workout, T + 10 * DAY, new Map([[bench.id, [{ weight: 60, reps: 5 }]]]));
    await doSession(workout, T + 20 * DAY, new Map([[bench.id, [{ weight: 70, reps: 5 }]]]));

    // Log a session for day 15, between them.
    const past = await startSession(db, workout.id, now, T + 15 * DAY);
    expect(past).toMatchObject({ startedAt: T + 15 * DAY, loggedAt: now });
    const view = (await loadSessionView(db, past.id))!;
    const benchEx = view.exercises.find((e) => e.se.exerciseId === bench.id)!;
    expect(benchEx.previous?.sets[0]?.weight).toBe(60); // day 10, not the newer day 20

    await setWeight(db, benchEx.sets[0]!.id, 65);
    await setAmount(db, benchEx.sets[0]!.id, 'reps', 6);
    await tickSet(db, benchEx.sets[0]!.id, undefined, now + 1000);
    expect(await finishSession(db, past.id, now + 2000)).toBe('saved');

    const saved = (await db.sessions.get(past.id))!;
    expect(saved.finishedAt).toBe(T + 15 * DAY);
    const logs = await db.setLogs.where('sessionId').equals(past.id).toArray();
    expect(logs.map((l) => l.doneAt)).toEqual([T + 15 * DAY]);

    // A new live session still gets the newest (day 20) values.
    const live = await startSession(db, workout.id, now + 3000);
    const liveBench = (await loadSessionView(db, live.id))!.exercises.find((e) => e.se.exerciseId === bench.id)!;
    expect(liveBench.previous?.sets[0]?.weight).toBe(70);
  });

  it('is not closed as stale while being entered, and cannot be in the future', async () => {
    const { workout } = await setup();
    const now = T + 30 * DAY;
    const past = await startSession(db, workout.id, now, T);
    await closeStaleSessions(db, now + HOUR);
    expect(await db.sessions.get(past.id)).toBeDefined();
    await closeStaleSessions(db, now + STALE_SESSION_MS + 1);
    expect(await db.sessions.get(past.id)).toBeUndefined(); // nothing ticked: discarded
    await expect(startSession(db, workout.id, now, now + DAY)).rejects.toThrow(/future/);
  });
});

describe('deleting things added by mistake', () => {
  it('deletes a never-logged slot, and its exercise if nothing else uses it', async () => {
    const { workout, bench } = await setup();
    const typo = await createExercise(db, { name: 'Bnech', measure: 'reps', bodyweight: false });
    const typoSlot = await addSlot(db, workout.id, typo.id, { targetSets: 3, note: '' });
    const benchAgain = await addSlot(db, workout.id, bench.id, { targetSets: 1, note: '' });

    await deleteSlot(db, typoSlot.id);
    expect(await db.workoutExercises.get(typoSlot.id)).toBeUndefined();
    expect(await db.exercises.get(typo.id)).toBeUndefined();

    await deleteSlot(db, benchAgain.id);
    expect(await db.exercises.get(bench.id)).toBeDefined(); // still used by the other bench slot
  });

  it('refuses to delete anything with history', async () => {
    const { workout, bench, benchSlot } = await setup();
    await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 5 }]]]));
    await expect(deleteSlot(db, benchSlot.id)).rejects.toThrow(/archived/);
    expect(await canDeleteWorkout(db, workout.id)).toBe(false);
    await expect(deleteWorkout(db, workout.id)).rejects.toThrow(/archived/);
    expect(await canDeleteProgram(db, workout.programId)).toBe(false);
    await expect(deleteProgram(db, workout.programId)).rejects.toThrow(/archived/);
    expect(await db.setLogs.count()).toBe(1);
  });

  it('counts a session in progress as history', async () => {
    const { workout } = await setup();
    await startSession(db, workout.id, T);
    expect(await canDeleteWorkout(db, workout.id)).toBe(false);
  });

  it('deletes a never-started workout with its slots', async () => {
    const { program, workout, bench } = await setup();
    const extra = await addWorkout(db, program.id, 'Oops');
    await addSlot(db, extra.id, bench.id, { targetSets: 3, note: '' });
    expect(await canDeleteWorkout(db, extra.id)).toBe(true);
    await deleteWorkout(db, extra.id);
    expect(await db.workouts.get(extra.id)).toBeUndefined();
    expect(await db.workoutExercises.where('workoutId').equals(extra.id).count()).toBe(0);
    expect(await listWorkouts(db, program.id)).toEqual([workout]);
  });

  it('deleting a mistaken new program brings the previous one back, history intact', async () => {
    const { program, workout, bench } = await setup();
    await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 5 }]]]));
    const mistake = await startNewProgram(db, program.id, 'Oops', T + HOUR);

    const back = await deleteProgram(db, mistake.id);
    expect(back?.id).toBe(program.id);
    const active = await getActiveProgram(db, 'weights');
    expect(active?.id).toBe(program.id);
    expect(active?.archivedAt).toBeUndefined();
    expect(await db.programs.get(mistake.id)).toBeUndefined();
    expect(await db.setLogs.count()).toBe(1);
    expect(await listWorkouts(db, program.id)).toHaveLength(1);
  });

  it('keeps prefill linked when a copied-from slot without history is deleted', async () => {
    const { program, workout, bench, benchSlot } = await setup();
    await doSession(workout, T, new Map([[bench.id, [{ weight: 60, reps: 5 }]]]));
    const p2 = await startNewProgram(db, program.id, 'P2', T + HOUR); // never trained
    const p3 = await startNewProgram(db, p2.id, 'P3', T + 2 * HOUR);
    const [p2Workout] = await listWorkouts(db, p2.id);
    const [p3Workout] = await listWorkouts(db, p3.id);
    const p3Bench = (await listSlots(db, p3Workout!.id)).find((s) => s.exerciseId === bench.id)!;

    await deleteWorkout(db, p2Workout!.id);
    expect((await db.workoutExercises.get(p3Bench.id))?.clonedFromId).toBe(benchSlot.id);
    const prev = await previousSets(db, { workoutExerciseId: p3Bench.id, exerciseId: bench.id });
    expect(prev?.sets[0]?.weight).toBe(60);
  });
});

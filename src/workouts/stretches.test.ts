import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import { summarizeSets } from '../lib/format';
import { loadWeeks } from '../progress/weeks';
import {
  addSet,
  addSlot,
  addWorkout,
  completeSet,
  createExercise,
  createProgram,
  finishSession,
  getActiveProgram,
  listSlots,
  listWorkouts,
  loadSessionView,
  placeholderFor,
  removeLastSet,
  sideOrdinal,
  startSession,
  tickSet,
} from './repo';
import {
  addStarterRoutine,
  CHECK_INTERVAL_MS,
  CHECK_WORKOUT_NAME,
  flexibilityCheckStatus,
  guidedSteps,
  STARTER_PROGRAM_NAME,
} from './stretches';

const T = 1_764_000_000_000;
const DAY = 24 * 3_600_000;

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

async function stretchWorkout() {
  const program = await createProgram(db, 'stretches', 'Post-lift', T);
  const workout = await addWorkout(db, program.id, 'Post-lift');
  const hamstring = await createExercise(db, { name: 'Hamstring', measure: 'seconds', bodyweight: false, perSide: true });
  const lats = await createExercise(db, { name: 'Lats', measure: 'seconds', bodyweight: false });
  await addSlot(db, workout.id, hamstring.id, { targetSets: 2, targetSeconds: 50, note: 'Back flat' });
  await addSlot(db, workout.id, lats.id, { targetSets: 2, targetSeconds: 40, note: '' });
  return { program, workout, hamstring, lats };
}

describe('starter routine', () => {
  it('adds a Post-lift program with the stretches and the monthly check', async () => {
    await addStarterRoutine(db, T);
    const program = await getActiveProgram(db, 'stretches');
    expect(program?.name).toBe(STARTER_PROGRAM_NAME);
    const workouts = await listWorkouts(db, program!.id);
    expect(workouts.map((w) => w.name)).toEqual([STARTER_PROGRAM_NAME, CHECK_WORKOUT_NAME]);

    const stretches = await listSlots(db, workouts[0]!.id);
    expect(stretches).toHaveLength(6);
    expect(stretches.every((s) => s.targetSets === 2 && s.targetSeconds === 50 && s.restSec === undefined)).toBe(true);
    const exercises = await db.exercises.bulkGet(stretches.map((s) => s.exerciseId));
    expect(exercises.filter((e) => e?.perSide)).toHaveLength(4);

    const checks = await listSlots(db, workouts[1]!.id);
    const checkExercises = await db.exercises.bulkGet(checks.map((s) => s.exerciseId));
    expect(checkExercises.map((e) => e?.measure)).toEqual(['cm', 'cm', 'cm']);
    expect(checkExercises.map((e) => e?.perSide)).toEqual([false, true, true]);
  });

  it('reuses a library exercise with the same name, so its history stays together', async () => {
    const existing = await createExercise(db, { name: 'calf stretch', measure: 'seconds', bodyweight: false, perSide: true });
    await addStarterRoutine(db, T);
    expect(await db.exercises.where('name').equalsIgnoreCase('Calf stretch').count()).toBe(1);
    expect(await db.workoutExercises.where('exerciseId').equals(existing.id).count()).toBe(1);
  });

  it("isn't added over an existing active program", async () => {
    await createProgram(db, 'stretches', 'Mine', T);
    await expect(addStarterRoutine(db, T)).rejects.toThrow();
    expect(await db.workouts.count()).toBe(0);
  });
});

describe('per-side sets', () => {
  it('a session has an L and an R row per set, and adds / removes them in pairs', async () => {
    const { workout } = await stretchWorkout();
    const session = await startSession(db, workout.id, T);
    let view = (await loadSessionView(db, session.id))!;
    const [ham, lats] = view.exercises;
    expect(ham!.sets.map((s) => s.side)).toEqual(['L', 'R', 'L', 'R']);
    expect(ham!.sets.map((s) => s.setIndex)).toEqual([0, 1, 2, 3]);
    expect(lats!.sets.map((s) => s.side)).toEqual([null, null]);

    await addSet(db, ham!.se.id);
    view = (await loadSessionView(db, session.id))!;
    expect(view.exercises[0]!.sets.map((s) => s.side)).toEqual(['L', 'R', 'L', 'R', 'L', 'R']);

    await removeLastSet(db, ham!.se.id);
    await removeLastSet(db, ham!.se.id);
    view = (await loadSessionView(db, session.id))!;
    expect(view.exercises[0]!.sets.map((s) => s.side)).toEqual(['L', 'R']);
    // The only set stays.
    await removeLastSet(db, ham!.se.id);
    expect((await loadSessionView(db, session.id))!.exercises[0]!.sets).toHaveLength(2);
  });

  it('placeholders match on side and set number', async () => {
    const { workout } = await stretchWorkout();
    const first = await startSession(db, workout.id, T);
    const view = (await loadSessionView(db, first.id))!;
    const values = [40, 45, 50, 55]; // L1, R1, L2, R2
    for (const [i, set] of view.exercises[0]!.sets.entries()) await completeSet(db, set.id, 'seconds', values[i]!, T + i);
    await finishSession(db, first.id, T + DAY / 24);

    const second = await startSession(db, workout.id, T + DAY);
    const next = (await loadSessionView(db, second.id))!.exercises[0]!;
    const placeholders = next.sets.map((s, i) => placeholderFor(next.previous, sideOrdinal(next.sets, i), s.side)?.seconds);
    expect(placeholders).toEqual([40, 45, 50, 55]);
    expect(summarizeSets(next.previous!.sets, 'seconds', false, 'kg')).toBe('L 40s, 50s · R 45s, 55s');
  });
});

describe('guided steps', () => {
  it('lists every set in order; holds last the target, else last time', async () => {
    const { workout } = await stretchWorkout();
    const session = await startSession(db, workout.id, T);
    const steps = guidedSteps((await loadSessionView(db, session.id))!);
    expect(steps.map((s) => `${s.exerciseName}${s.side ?? ''}${s.setNumber}/${s.totalSets}:${s.holdSec}`)).toEqual([
      'HamstringL1/2:50',
      'HamstringR1/2:50',
      'HamstringL2/2:50',
      'HamstringR2/2:50',
      'Lats1/2:40',
      'Lats2/2:40',
    ]);
    expect(steps[0]!.note).toBe('Back flat');
  });

  it('a finished hold logs the seconds really held at the moment it ended', async () => {
    const { workout } = await stretchWorkout();
    const session = await startSession(db, workout.id, T);
    const [step] = guidedSteps((await loadSessionView(db, session.id))!);
    await completeSet(db, step!.set.id, 'seconds', 60, T + 70_000);
    const set = await db.setLogs.get(step!.set.id);
    expect(set).toMatchObject({ seconds: 60, doneAt: T + 70_000, side: 'L' });
    // Quitting early and saving keeps only what was done.
    expect(await finishSession(db, session.id, T + 80_000)).toBe('saved');
    expect(await db.setLogs.where('sessionId').equals(session.id).count()).toBe(1);
  });
});

describe('flexibility check', () => {
  async function checkWorkout() {
    await addStarterRoutine(db, T);
    const program = await getActiveProgram(db, 'stretches');
    return (await listWorkouts(db, program!.id))[1]!;
  }

  it('is due until done, then again after 4 weeks', async () => {
    expect(await flexibilityCheckStatus(db, T)).toBeNull();
    const check = await checkWorkout();
    expect(await flexibilityCheckStatus(db, T)).toMatchObject({ due: true, last: null, workoutId: check.id });

    const session = await startSession(db, check.id, T);
    const view = (await loadSessionView(db, session.id))!;
    // Toe touch short of the toes: negative cm.
    await completeSet(db, view.exercises[0]!.sets[0]!.id, 'cm', -3, T);
    await finishSession(db, session.id, T + 60_000);

    expect(await flexibilityCheckStatus(db, T + DAY)).toMatchObject({ due: false, last: T });
    expect((await flexibilityCheckStatus(db, T + CHECK_INTERVAL_MS))?.due).toBe(true);
  });

  it('a cm set is ticked with its placeholder like any other', async () => {
    const check = await checkWorkout();
    const session = await startSession(db, check.id, T);
    const set = (await loadSessionView(db, session.id))!.exercises[0]!.sets[0]!;
    expect(await tickSet(db, set.id, { weight: null, unit: 'kg', cm: 0 }, T)).toBe(true);
    expect((await db.setLogs.get(set.id))?.cm).toBe(0);
  });

  it('the weekly view compares the best cm, not a sum', async () => {
    const check = await checkWorkout();
    const measure = async (at: number, values: number[]) => {
      const session = await startSession(db, check.id, at);
      const knee = (await loadSessionView(db, session.id))!.exercises[1]!; // Knee-to-wall, per side
      for (const [i, set] of knee.sets.entries()) await completeSet(db, set.id, 'cm', values[i]!, at);
      await finishSession(db, session.id, at + 60_000);
    };
    await measure(T, [8, 10]);
    await measure(T + 4 * 7 * DAY, [9, 12]);
    const weeks = await loadWeeks(db, T + 4 * 7 * DAY + 60_000);
    const knee = weeks[0]!.exercises.find((e) => e.name === 'Knee-to-wall')!;
    expect(knee.measure).toBe('cm');
    expect(knee.change).toMatchObject({ type: 'amount', delta: 2 });
  });
});

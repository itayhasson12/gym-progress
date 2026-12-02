import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import { summarizeSets } from '../lib/format';
import { buildWeeks, readHistory } from '../progress/weeks';
import { buildStatsWeeks, exercisePoints, personalRecords } from '../progress/stats';
import {
  addSet,
  addSlot,
  addWorkout,
  countSetsNotIn,
  createExercise,
  createProgram,
  finishSession,
  loadSessionView,
  placeholderFor,
  relabelSetUnits,
  setAmount,
  setWeight,
  startSession,
  tickSet,
  updateExercise,
} from './repo';

const T = 1_764_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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
  const program = await createProgram(db, 'weights', 'P', T);
  const workout = await addWorkout(db, program.id, 'A1');
  const cable = await createExercise(db, { name: 'Cable row', measure: 'reps', bodyweight: false });
  await addSlot(db, workout.id, cable.id, { targetSets: 2, repMin: 8, repMax: 12, restSec: 90, note: '' });
  return { workout, cable };
}

/** One session, every set typed and ticked. */
async function logSession(workoutId: string, at: number, weights: (number | null)[], reps = 10) {
  const session = await startSession(db, workoutId, at);
  const view = (await loadSessionView(db, session.id))!;
  for (const [i, set] of view.exercises[0]!.sets.entries()) {
    await setWeight(db, set.id, weights[i] ?? null);
    await setAmount(db, set.id, 'reps', reps);
    await tickSet(db, set.id, undefined, at + i);
  }
  await finishSession(db, session.id, at + HOUR);
  return session;
}

describe('weight units', () => {
  it('saves new sets exactly as typed, in the exercise’s current unit', async () => {
    const { workout, cable } = await setup();
    expect(cable.weightUnit).toBe('kg');
    await updateExercise(db, cable.id, { weightUnit: 'lb' });
    const session = await logSession(workout.id, T, [42.5, 42.5]);
    const sets = (await loadSessionView(db, session.id))!.exercises[0]!.sets;
    expect(sets.map((s) => [s.weight, s.unit])).toEqual([[42.5, 'lb'], [42.5, 'lb']]);
  });

  it('switching kg → lb → kg never touches logged sets', async () => {
    const { workout, cable } = await setup();
    await logSession(workout.id, T, [60, 62.5]);
    const before = await db.setLogs.toArray();

    await updateExercise(db, cable.id, { weightUnit: 'lb' });
    expect(await db.setLogs.toArray()).toEqual(before);
    // Shown converted while in lb...
    const prev = (await readHistory(db)).setLogs.sort((a, b) => a.setIndex - b.setIndex);
    expect(summarizeSets(prev, 'reps', false, 'lb')).toBe('132.3 lb × 10, 137.8 lb × 10');

    await updateExercise(db, cable.id, { weightUnit: 'kg' });
    expect(await db.setLogs.toArray()).toEqual(before);
    // ...and exactly as before once back in kg.
    expect(summarizeSets(prev, 'reps', false, 'kg')).toBe('60 kg × 10, 62.5 kg × 10');
  });

  it('a ticked empty set takes last time’s weight, converted to the current unit as shown', async () => {
    const { workout, cable } = await setup();
    await logSession(workout.id, T, [20, 20]);
    await updateExercise(db, cable.id, { weightUnit: 'lb' });

    const session = await startSession(db, workout.id, T + DAY);
    const ex = (await loadSessionView(db, session.id))!.exercises[0]!;
    expect(ex.sets.every((s) => s.unit === 'lb' && s.weight === null)).toBe(true);
    const placeholder = placeholderFor(ex.previous, 0);
    expect(placeholder).toMatchObject({ weight: 20, unit: 'kg' });
    await tickSet(db, ex.sets[0]!.id, placeholder, T + DAY);
    expect(await db.setLogs.get(ex.sets[0]!.id)).toMatchObject({ weight: 44.1, unit: 'lb', reps: 10 });
  });

  it('a weight typed before switching keeps its unit; + Set carries it on', async () => {
    const { workout, cable } = await setup();
    const session = await startSession(db, workout.id, T);
    const ex = (await loadSessionView(db, session.id))!.exercises[0]!;
    await setWeight(db, ex.sets[0]!.id, 60);
    await updateExercise(db, cable.id, { weightUnit: 'lb' });
    await setAmount(db, ex.sets[0]!.id, 'reps', 8);
    await tickSet(db, ex.sets[0]!.id, undefined, T);
    expect(await db.setLogs.get(ex.sets[0]!.id)).toMatchObject({ weight: 60, unit: 'kg' });

    // Typing now saves lb.
    await setWeight(db, ex.sets[1]!.id, 135);
    expect(await db.setLogs.get(ex.sets[1]!.id)).toMatchObject({ weight: 135, unit: 'lb' });
    await addSet(db, ex.se.id);
    const sets = (await loadSessionView(db, session.id))!.exercises[0]!.sets;
    expect(sets[2]).toMatchObject({ weight: 135, unit: 'lb' });
  });

  it('weekly changes compare in the exercise’s current unit', async () => {
    const { workout, cable } = await setup();
    await logSession(workout.id, T - 7 * DAY, [20, 20]);
    await updateExercise(db, cable.id, { weightUnit: 'lb' });
    await logSession(workout.id, T, [50, 50]);
    const weeks = buildWeeks({ ...(await readHistory(db)), photos: [], now: T });
    const ex = weeks[0]!.exercises[0]!;
    expect(ex.unit).toBe('lb');
    // 50 lb vs 20 kg (44.09 lb).
    expect(ex.change).toMatchObject({ type: 'weight', deltaWeight: 5.9, unit: 'lb' });
  });

  it('the same weight in the other unit counts as the same top set', async () => {
    const { workout, cable } = await setup();
    await logSession(workout.id, T - 7 * DAY, [20, 20], 8);
    await updateExercise(db, cable.id, { weightUnit: 'lb' });
    await logSession(workout.id, T, [44.1, 44.1], 10);
    const ex = buildWeeks({ ...(await readHistory(db)), photos: [], now: T })[0]!.exercises[0]!;
    expect(ex.change).toMatchObject({ type: 'amount', delta: 4 });
  });

  it('stats: the exercise in its own unit, weekly volume in kg', async () => {
    const { workout, cable } = await setup();
    await logSession(workout.id, T - 7 * DAY, [20, 20]);
    await updateExercise(db, cable.id, { weightUnit: 'lb' });
    await logSession(workout.id, T, [50, 50]);
    const input = { ...(await readHistory(db)), now: T };

    const points = exercisePoints(input, cable.id);
    expect(points.map((p) => Math.round(p.value * 100) / 100)).toEqual([44.09, 50]);
    const records = personalRecords(input, cable.id);
    expect(records[0]).toMatchObject({ label: 'Heaviest set', value: 50, unit: 'weight' });

    const weeks = buildStatsWeeks(input);
    const tonnage = weeks.map((w) => Math.round(w.tonnageKg * 10) / 10).filter((t) => t > 0);
    expect(tonnage).toEqual([400, Math.round(50 * 0.45359237 * 20 * 10) / 10]);
  });

  it('"past sets were in lb" relabels only the unit, never the numbers', async () => {
    const { workout, cable } = await setup();
    await logSession(workout.id, T - DAY, [50, 50]);
    await logSession(workout.id, T, [55, null]);
    const other = await createExercise(db, { name: 'Bench', measure: 'reps', bodyweight: false });
    await db.setLogs.add({
      id: 'other', sessionExerciseId: 'x', sessionId: 'x', exerciseId: other.id, setIndex: 0, weight: 60, unit: 'kg', reps: 5, side: null,
    });
    const before = await db.setLogs.orderBy('id').toArray();

    expect(await countSetsNotIn(db, cable.id, 'lb')).toBe(3); // the null weight doesn't count
    expect(await relabelSetUnits(db, cable.id, 'lb')).toBe(3);

    const after = await db.setLogs.orderBy('id').toArray();
    expect(after).toEqual(before.map((s) => (s.exerciseId === cable.id ? { ...s, unit: 'lb' } : s)));
    expect((await db.exercises.get(cable.id))?.weightUnit).toBe('lb');
    expect(await countSetsNotIn(db, cable.id, 'lb')).toBe(0);
    expect(await db.setLogs.get('other')).toMatchObject({ weight: 60, unit: 'kg' });
    // Now shown as logged, not converted.
    const history = await readHistory(db);
    const ex = buildWeeks({ ...history, photos: [], now: T })[0]!.exercises.find((e) => e.exerciseId === cable.id)!;
    expect(summarizeSets(ex.sets, 'reps', false, ex.unit)).toBe('55 lb × 10, BW × 10');
    // Running it again changes nothing.
    expect(await relabelSetUnits(db, cable.id, 'lb')).toBe(0);
  });
});

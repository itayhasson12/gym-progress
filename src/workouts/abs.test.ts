import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import { addCoreWorkout, CORE_PROGRESSION_RULE, seedCoreTemplate } from './abs';
import {
  addWorkout,
  createExercise,
  createProgram,
  deleteWorkout,
  getActiveProgram,
  listPrograms,
  listSlots,
  listWorkouts,
} from './repo';

const T = 1_764_000_000_000;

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

describe('Core abs workout', () => {
  it('creates a Core abs program when there is none, with the 4 exercises', async () => {
    const workout = await addCoreWorkout(db, T);
    expect(workout?.name).toBe('Core');
    const program = await getActiveProgram(db, 'abs');
    expect(program).toMatchObject({ name: 'Core', kind: 'abs', active: true });

    const slots = await listSlots(db, workout!.id);
    const exercises = await db.exercises.bulkGet(slots.map((s) => s.exerciseId));
    expect(
      slots.map((s, i) => [exercises[i]!.name, exercises[i]!.weightUnit, s.targetSets, s.repMin, s.repMax, s.restSec]),
    ).toEqual([
      ['Hanging knee raise', 'kg', 3, 8, 12, 0],
      ['Ab wheel rollout', 'kg', 3, 6, 10, 0],
      ['Pallof press', 'lb', 3, 10, 12, 0],
      ['Cable crunch', 'lb', 3, 10, 15, 60],
    ]);
    expect(exercises.map((e) => e!.bodyweight)).toEqual([true, true, false, false]);
    expect(slots[0]!.note).toBe(`${CORE_PROGRESSION_RULE}\nNext: straight-leg raise → toes-to-bar → ankle weight`);
    expect(slots[3]!.note).toBe('Rest = between rounds. Slow 2–3s eccentric');
  });

  it('adds Core to the active abs program and keeps its workouts', async () => {
    const program = await createProgram(db, 'abs', 'My abs', T);
    await addWorkout(db, program.id, 'Abs 1');
    await addCoreWorkout(db, T);
    expect((await listPrograms(db, 'abs')).length).toBe(1);
    expect((await listWorkouts(db, program.id)).map((w) => w.name)).toEqual(['Abs 1', 'Core']);
  });

  it('is skipped when a Core workout exists, and never runs twice', async () => {
    const program = await createProgram(db, 'abs', 'My abs', T);
    await addWorkout(db, program.id, 'core');
    expect(await addCoreWorkout(db, T)).toBeNull();
    expect(await db.exercises.count()).toBe(0);

    await addWorkout(db, program.id, 'Other');
    await db.workouts.where('programId').equals(program.id).modify((w) => {
      if (w.name === 'core') w.archived = true;
    });
    expect(await addCoreWorkout(db, T)).not.toBeNull();
    expect(await addCoreWorkout(db, T)).toBeNull();
    expect(await db.exercises.count()).toBe(4);
  });

  it('reuses library exercises by name and leaves them as they are', async () => {
    const wheel = await createExercise(db, { name: 'ab wheel rollout', measure: 'reps', bodyweight: false });
    const workout = await addCoreWorkout(db, T);
    const slots = await listSlots(db, workout!.id);
    expect(slots[1]!.exerciseId).toBe(wheel.id);
    expect(await db.exercises.get(wheel.id)).toEqual(wheel);
    expect(await db.exercises.count()).toBe(4);
  });

  it('the startup seed runs once: deleting Core does not bring it back', async () => {
    await seedCoreTemplate(db, T);
    const workout = (await listWorkouts(db, (await getActiveProgram(db, 'abs'))!.id))[0]!;
    await deleteWorkout(db, workout.id);
    await seedCoreTemplate(db, T);
    expect(await db.workouts.count()).toBe(0);
  });
});

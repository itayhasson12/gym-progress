import Dexie, { type Table } from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, SCHEMA_V1, SCHEMA_V2, type GymDb } from './db';
import { newId } from './ids';
import type {
  BodyWeight,
  Exercise,
  MetaEntry,
  Photo,
  Program,
  Run,
  Session,
  SessionExercise,
  SetLog,
  Workout,
  WorkoutExercise,
} from './types';

/**
 * Frozen copy of version 1 as released. If this test fails, a released schema
 * version was edited: undo that and add a new version instead (see db.ts).
 */
const RELEASED_V1: Record<string, string> = {
  programs: 'id, kind',
  workouts: 'id, programId',
  exercises: 'id, name',
  workoutExercises: 'id, workoutId, exerciseId',
  sessions: 'id, workoutId, startedAt',
  sessionExercises: 'id, sessionId, exerciseId, workoutExerciseId',
  setLogs: 'id, sessionExerciseId, sessionId, exerciseId',
  bodyWeights: 'id, date',
  photos: 'id, takenAt, sessionId',
  runs: 'id, date',
  meta: 'key',
};

const T = 1_764_000_000_000; // a fixed moment, epoch ms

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

async function expectRoundTrip<Row, Key>(table: Table<Row, Key>, row: Row, key: Key) {
  await table.add(row);
  expect(await table.get(key)).toEqual(row);
}

describe('schema version 1', () => {
  it('is unchanged since release', () => {
    expect(SCHEMA_V1).toEqual(RELEASED_V1);
  });

  it('creates exactly these stores, keys and indexes in IndexedDB', () => {
    const idb = db.backendDB();
    const storeNames = Array.from(idb.objectStoreNames).sort();
    expect(storeNames).toEqual(Object.keys(RELEASED_V1).sort());

    const tx = idb.transaction(storeNames, 'readonly');
    for (const [name, spec] of Object.entries(RELEASED_V1)) {
      const [primaryKey, ...indexes] = spec.split(',').map((part) => part.trim());
      const store = tx.objectStore(name);
      expect(store.keyPath, name).toBe(primaryKey);
      expect(store.autoIncrement, name).toBe(false);
      expect(Array.from(store.indexNames).sort(), name).toEqual(indexes.sort());
    }
  });
});

describe('schema version 2 (weight units)', () => {
  it('is the current version and keeps the v1 stores and indexes', () => {
    expect(db.verno).toBe(2);
    expect(SCHEMA_V2).toEqual(RELEASED_V1);
  });

  it('upgrades a v1 database without losing or changing anything', async () => {
    const oldName = `test-v1-${newId()}`;
    // A database exactly as v1 left it: setLogs with weightKg, exercises without weightUnit.
    const old = new Dexie(oldName);
    old.version(1).stores(SCHEMA_V1);
    await old.open();
    const exercises = [
      { id: 'bench', name: 'Bench press', measure: 'reps', perSide: false, archived: false },
      { id: 'pull', name: 'מתח', measure: 'reps', perSide: false, bodyweight: true, archived: false },
      { id: 'plank', name: 'Plank', measure: 'seconds', perSide: false, bodyweight: true, archived: true },
    ];
    const sessions = [
      { id: 's1', workoutId: 'w1', startedAt: T, finishedAt: T + 3_600_000, note: 'הערה' },
      { id: 's2', workoutId: 'w1', startedAt: T + 86_400_000, note: '' }, // still open
    ];
    const sessionExercises = [
      { id: 'se1', sessionId: 's1', exerciseId: 'bench', workoutExerciseId: 'we1', exerciseName: 'Bench press', order: 0, note: '' },
      { id: 'se2', sessionId: 's1', exerciseId: 'pull', workoutExerciseId: null, exerciseName: 'מתח', order: 1, note: '' },
      { id: 'se3', sessionId: 's2', exerciseId: 'bench', workoutExerciseId: 'we1', exerciseName: 'Bench press', order: 0, note: '' },
    ];
    const setLogs = [
      { id: 'l1', sessionExerciseId: 'se1', sessionId: 's1', exerciseId: 'bench', setIndex: 0, weightKg: 62.5, reps: 8, side: null, doneAt: T + 1 },
      { id: 'l2', sessionExerciseId: 'se1', sessionId: 's1', exerciseId: 'bench', setIndex: 1, weightKg: 61.25, reps: 6, side: null },
      { id: 'l3', sessionExerciseId: 'se2', sessionId: 's1', exerciseId: 'pull', setIndex: 0, weightKg: null, reps: 8, side: null },
      { id: 'l4', sessionExerciseId: 'se2', sessionId: 's1', exerciseId: 'pull', setIndex: 1, weightKg: -20, reps: 5, side: null },
      { id: 'l5', sessionExerciseId: 'se2', sessionId: 's1', exerciseId: 'pull', setIndex: 2, weightKg: 0, reps: 3, side: null },
      { id: 'l6', sessionExerciseId: 'se3', sessionId: 's2', exerciseId: 'bench', setIndex: 0, weightKg: null, side: null },
    ];
    const bodyWeights = [{ id: 'b1', date: '2026-11-29', kg: 78.4 }];
    const runs = [{ id: 'r1', date: '2026-11-30', distanceKm: 5.2, durationSec: 1_710, note: '' }];
    const meta = [{ key: 'lastBackupAt', value: T }];
    await old.table('exercises').bulkAdd(exercises);
    await old.table('sessions').bulkAdd(sessions);
    await old.table('sessionExercises').bulkAdd(sessionExercises);
    await old.table('setLogs').bulkAdd(setLogs);
    await old.table('bodyWeights').bulkAdd(bodyWeights);
    await old.table('runs').bulkAdd(runs);
    await old.table('meta').bulkAdd(meta);
    old.close();

    const upgraded = createDb(oldName);
    try {
      await upgraded.open();
      expect(upgraded.verno).toBe(2);

      // Every set is still there with the same weight, now with unit 'kg'.
      const sets = await upgraded.setLogs.orderBy('id').toArray();
      expect(sets).toEqual(
        setLogs.map(({ weightKg, ...rest }) => ({ ...rest, weight: weightKg, unit: 'kg' })),
      );
      for (const set of sets) expect(set).not.toHaveProperty('weightKg');

      // Exercises only gained weightUnit 'kg'.
      expect(await upgraded.exercises.orderBy('id').toArray()).toEqual(
        [...exercises].sort((a, b) => a.id.localeCompare(b.id)).map((e) => ({ ...e, weightUnit: 'kg' })),
      );

      // Everything else is untouched.
      expect(await upgraded.sessions.orderBy('id').toArray()).toEqual(sessions);
      expect(await upgraded.sessionExercises.orderBy('id').toArray()).toEqual(sessionExercises);
      expect(await upgraded.bodyWeights.toArray()).toEqual(bodyWeights);
      expect(await upgraded.runs.toArray()).toEqual(runs);
      expect(await upgraded.meta.toArray()).toEqual(meta);

      // Indexes still work after the upgrade.
      expect(await upgraded.setLogs.where('sessionId').equals('s1').count()).toBe(5);
      expect(await upgraded.setLogs.where('exerciseId').equals('pull').count()).toBe(3);
    } finally {
      upgraded.close();
      await Dexie.delete(oldName);
    }
  });
});

describe('records', () => {
  it('round-trip through every table', async () => {
    const program: Program = {
      id: newId(),
      name: 'Upper / Lower',
      kind: 'weights',
      active: true,
      createdAt: T,
    };
    const workout: Workout = {
      id: newId(),
      programId: program.id,
      name: 'A1',
      order: 0,
      archived: false,
    };
    // User-entered names are often Hebrew.
    const exercise: Exercise = {
      id: newId(),
      name: 'מתח',
      measure: 'reps',
      perSide: false,
      weightUnit: 'lb',
      archived: false,
    };
    const slot: WorkoutExercise = {
      id: newId(),
      workoutId: workout.id,
      exerciseId: exercise.id,
      order: 0,
      targetSets: 3,
      repMin: 5,
      repMax: 8,
      restSec: 120,
      note: 'Full hang at the bottom',
      archived: false,
    };
    const session: Session = {
      id: newId(),
      workoutId: workout.id,
      startedAt: T,
      finishedAt: T + 3_600_000,
      note: 'Felt strong',
    };
    const sessionExercise: SessionExercise = {
      id: newId(),
      sessionId: session.id,
      exerciseId: exercise.id,
      workoutExerciseId: slot.id,
      exerciseName: exercise.name,
      order: 0,
      targetSets: 3,
      repMin: 5,
      repMax: 8,
      restSec: 120,
      note: slot.note,
    };
    const setLog: SetLog = {
      id: newId(),
      sessionExerciseId: sessionExercise.id,
      sessionId: session.id,
      exerciseId: exercise.id,
      setIndex: 0,
      weight: 10,
      unit: 'kg',
      reps: 8,
      side: null,
    };
    const bodyWeight: BodyWeight = { id: newId(), date: '2026-11-29', kg: 78.4 };
    const run: Run = { id: newId(), date: '2026-11-30', distanceKm: 5.2, durationSec: 1_710, note: '' };
    const meta: MetaEntry = { key: 'sideSwitchSec', value: 5 };

    await expectRoundTrip(db.programs, program, program.id);
    await expectRoundTrip(db.workouts, workout, workout.id);
    await expectRoundTrip(db.exercises, exercise, exercise.id);
    await expectRoundTrip(db.workoutExercises, slot, slot.id);
    await expectRoundTrip(db.sessions, session, session.id);
    await expectRoundTrip(db.sessionExercises, sessionExercise, sessionExercise.id);
    await expectRoundTrip(db.setLogs, setLog, setLog.id);
    await expectRoundTrip(db.bodyWeights, bodyWeight, bodyWeight.id);
    await expectRoundTrip(db.runs, run, run.id);
    await expectRoundTrip(db.meta, meta, meta.key);
  });

  it('stores photos as Blobs', async () => {
    const photo: Photo = {
      id: newId(),
      takenAt: T,
      blob: new Blob(['full-size'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumbnail'], { type: 'image/jpeg' }),
    };
    await db.photos.add(photo);

    const stored = await db.photos.get(photo.id);
    expect(stored?.blob).toBeInstanceOf(Blob);
    expect(stored?.blob.type).toBe('image/jpeg');
    expect(await stored?.blob.text()).toBe('full-size');
    expect(await stored?.thumb.text()).toBe('thumbnail');
  });

  it('keeps nulls for bodyweight, today-only exercises and non-per-side sets', async () => {
    const sessionId = newId();
    const exerciseId = newId();
    const slotId = newId();
    const fromTemplate: SessionExercise = {
      id: newId(),
      sessionId,
      exerciseId,
      workoutExerciseId: slotId,
      exerciseName: 'Pull-up',
      order: 0,
      note: '',
    };
    const todayOnly: SessionExercise = { ...fromTemplate, id: newId(), workoutExerciseId: null, order: 1 };
    const bodyweightSet: SetLog = {
      id: newId(),
      sessionExerciseId: fromTemplate.id,
      sessionId,
      exerciseId,
      setIndex: 0,
      weight: null,
      unit: 'kg',
      reps: 8,
      side: null,
    };
    await db.sessionExercises.bulkAdd([fromTemplate, todayOnly]);
    await db.setLogs.add(bodyweightSet);

    const storedSet = await db.setLogs.get(bodyweightSet.id);
    expect(storedSet?.weight).toBeNull();
    expect(storedSet?.side).toBeNull();
    expect((await db.sessionExercises.get(todayOnly.id))?.workoutExerciseId).toBeNull();

    // null isn't a valid IndexedDB key, so today-only rows are left out of the
    // workoutExerciseId index but are still found through their session.
    expect(await db.sessionExercises.where('workoutExerciseId').equals(slotId).count()).toBe(1);
    expect(await db.sessionExercises.orderBy('workoutExerciseId').count()).toBe(1);
    expect(await db.sessionExercises.where('sessionId').equals(sessionId).count()).toBe(2);
  });
});

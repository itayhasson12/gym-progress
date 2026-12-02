import Dexie, { type Table } from 'dexie';
import { upgradeExerciseV2, upgradeSetLogV2 } from './migrations';
import type {
  BodyWeight,
  Exercise,
  Id,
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

export const DB_NAME = 'gym-progress';

export type GymDb = Dexie & {
  programs: Table<Program, Id>;
  workouts: Table<Workout, Id>;
  exercises: Table<Exercise, Id>;
  workoutExercises: Table<WorkoutExercise, Id>;
  sessions: Table<Session, Id>;
  sessionExercises: Table<SessionExercise, Id>;
  setLogs: Table<SetLog, Id>;
  bodyWeights: Table<BodyWeight, Id>;
  photos: Table<Photo, Id>;
  runs: Table<Run, Id>;
  meta: Table<MetaEntry, string>;
};

// Schema history. A released version is frozen: never edit it. To change the
// schema, add the next version below with an upgrade function if existing rows
// need changing, plus a test in db.test.ts that seeds a database at the old
// version, opens it with the new code and checks that nothing was lost.
// Primary keys are UUID strings that we generate (not auto-increment).
// Adding an optional, non-indexed field (as Phase 2 did with
// Exercise.bodyweight, WorkoutExercise.clonedFromId and SetLog.doneAt, and
// Phase 6 with SetLog.cm and the 'cm' measure, and the Runs tab with
// Run.enteredAt) doesn't
// change the IndexedDB schema and needs no new version, as long as older rows
// without the field still read correctly.

/** Version 1 (Phase 1). */
export const SCHEMA_V1 = {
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
} as const;

/**
 * Version 2 (weight units): same stores and indexes as v1. setLogs.weightKg
 * became weight + unit ('kg' | 'lb'), and exercises got weightUnit. The
 * upgrade copies every old weight with unit 'kg'; no row is added or removed.
 */
export const SCHEMA_V2 = SCHEMA_V1;

export function createDb(name: string = DB_NAME): GymDb {
  const db = new Dexie(name) as GymDb;
  db.version(1).stores(SCHEMA_V1);
  db.version(2)
    .stores(SCHEMA_V2)
    .upgrade(async (tx) => {
      await tx.table('setLogs').toCollection().modify((row) => upgradeSetLogV2(row));
      await tx.table('exercises').toCollection().modify((row) => upgradeExerciseV2(row));
    });
  return db;
}

/** The app's database. Opened in main.tsx before the UI renders. */
export const db = createDb();

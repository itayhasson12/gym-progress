// The "Core" abs workout, added once on startup (seedCoreTemplate). It only
// adds templates: it never changes or removes anything that exists, and it
// skips itself when a "Core" workout is already there.

import type { GymDb } from '../db/db';
import { getMeta, setMeta } from '../db/meta';
import type { EpochMs, Workout, WeightUnit } from '../db/types';
import { addSlot, addWorkout, createExercise, createProgram, getActiveProgram } from './repo';

interface CoreExercise {
  name: string;
  bodyweight: boolean;
  weightUnit: WeightUnit;
  repMin: number;
  repMax: number;
  restSec: number;
  note: string;
}

export const CORE_NAME = 'Core';

/** Workouts have no note of their own, so the rule goes on the first exercise. */
export const CORE_PROGRESSION_RULE = 'Top of range on all 3 sets with clean form → next step or more load.';

/**
 * A circuit: rest 0 between moves, the round rest on the last one. 3 sets
 * (rounds) each.
 */
export const CORE_EXERCISES: CoreExercise[] = [
  {
    name: 'Hanging knee raise',
    bodyweight: true,
    weightUnit: 'kg',
    repMin: 8,
    repMax: 12,
    restSec: 0,
    note: `${CORE_PROGRESSION_RULE}\nNext: straight-leg raise → toes-to-bar → ankle weight`,
  },
  {
    name: 'Ab wheel rollout',
    bodyweight: true,
    weightUnit: 'kg',
    repMin: 6,
    repMax: 10,
    restSec: 0,
    note: 'Plank → kneeling → longer kneeling → standing (partial)',
  },
  {
    name: 'Pallof press',
    bodyweight: false,
    weightUnit: 'lb',
    repMin: 10,
    repMax: 12,
    restSec: 0,
    note: 'Reps per side. Progress: load or step further out',
  },
  {
    name: 'Cable crunch',
    bodyweight: false,
    weightUnit: 'lb',
    repMin: 10,
    repMax: 15,
    restSec: 60,
    note: 'Rest = between rounds. Slow 2–3s eccentric',
  },
];

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/**
 * Adds the Core workout to the active abs program, or creates a "Core" abs
 * program for it when there's none. Skipped if any abs program already has a
 * (non-archived) workout named Core. Library exercises with the same name are
 * reused as they are (unit included), so their history stays together.
 * Returns the new workout, or null when skipped.
 */
export async function addCoreWorkout(db: GymDb, now: EpochMs = Date.now()): Promise<Workout | null> {
  return db.transaction('rw', [db.programs, db.workouts, db.exercises, db.workoutExercises], async () => {
    const absPrograms = await db.programs.where('kind').equals('abs').toArray();
    const absIds = new Set(absPrograms.map((p) => p.id));
    const workouts = await db.workouts.toArray();
    if (workouts.some((w) => absIds.has(w.programId) && !w.archived && sameName(w.name, CORE_NAME))) return null;

    const program = (await getActiveProgram(db, 'abs')) ?? (await createProgram(db, 'abs', CORE_NAME, now));
    const workout = await addWorkout(db, program.id, CORE_NAME);
    const library = await db.exercises.toArray();
    for (const item of CORE_EXERCISES) {
      const existing = library.find((e) => !e.archived && e.measure === 'reps' && sameName(e.name, item.name));
      const exercise =
        existing ??
        (await createExercise(db, {
          name: item.name,
          measure: 'reps',
          bodyweight: item.bodyweight,
          weightUnit: item.weightUnit,
        }));
      await addSlot(db, workout.id, exercise.id, {
        targetSets: 3,
        repMin: item.repMin,
        repMax: item.repMax,
        restSec: item.restSec,
        note: item.note,
      });
    }
    return workout;
  });
}

/**
 * Runs addCoreWorkout once per database (meta.coreSeeded), so deleting or
 * renaming the workout later doesn't bring it back on the next launch.
 */
export async function seedCoreTemplate(db: GymDb, now: EpochMs = Date.now()): Promise<void> {
  if (await getMeta<boolean>(db, 'coreSeeded')) return;
  await db.transaction('rw', [db.meta, db.programs, db.workouts, db.exercises, db.workoutExercises], async () => {
    if (await getMeta<boolean>(db, 'coreSeeded')) return;
    await addCoreWorkout(db, now);
    await setMeta(db, 'coreSeeded', true);
  });
}

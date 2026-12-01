// Stretches (docs/spec.md, "Stretches"): the starter routine, the monthly
// flexibility check, and the step list of guided mode. Sessions themselves are
// the generic workout sessions in repo.ts, kind 'stretches'.

import type { GymDb } from '../db/db';
import type { EpochMs, Id, Measure, Program, SetLog, Side } from '../db/types';
import { amountFieldOf } from '../lib/format';
import {
  addSlot,
  addWorkout,
  createExercise,
  createProgram,
  getActiveProgram,
  listSlots,
  listWorkouts,
  placeholderFor,
  sideOrdinal,
  type SessionView,
} from './repo';

interface StarterExercise {
  name: string;
  measure: Measure;
  perSide: boolean;
  targetSets: number;
  targetSeconds?: number;
  note: string;
}

const stretch = (name: string, perSide: boolean, note: string): StarterExercise => ({
  name,
  measure: 'seconds',
  perSide,
  targetSets: 2,
  targetSeconds: 50,
  note,
});

const check = (name: string, perSide: boolean, note: string): StarterExercise => ({
  name,
  measure: 'cm',
  perSide,
  targetSets: 1,
  note,
});

/** Post-lift stretches: 2 × 50s per side (~17 min). */
export const STARTER_STRETCHES: StarterExercise[] = [
  stretch('Hamstring stretch', true, 'Heel on a bench, leg straight. Hinge at the hips, back flat.'),
  stretch('Kneeling lunge stretch', true, 'Back knee down, tuck the pelvis, squeeze the glute. Hold the back foot for the quad.'),
  stretch('Figure-4 stretch', true, 'Ankle over the other knee, pull that thigh in.'),
  stretch('Calf stretch', true, 'Hands on the wall, back heel down, knee straight.'),
  stretch('Doorway chest stretch', false, 'Forearms on the door frame at shoulder height, step through.'),
  stretch('Overhead lat stretch', false, 'Hands on a bench or bar, hips back, sink the chest.'),
];

/** Monthly flexibility check, in cm (bigger = better). */
export const STARTER_CHECK: StarterExercise[] = [
  check('Toe touch', false, 'Standing, knees straight: cm past the toes (short of them = minus).'),
  check('Knee-to-wall', true, 'Heel down, knee touches the wall: cm from the big toe to the wall.'),
  check('Kneeling lunge to wall', true, 'Same setup every time. Write here what you measure.'),
];

export const STARTER_PROGRAM_NAME = 'Post-lift';
export const CHECK_WORKOUT_NAME = 'Monthly check';

/**
 * "Add starter routine" on the empty Stretches tab: a Post-lift program with
 * the stretches workout and the monthly flexibility check. Reuses library
 * exercises with the same name and measure, so their history stays together.
 */
export async function addStarterRoutine(db: GymDb, now: EpochMs = Date.now()): Promise<Program> {
  return db.transaction('rw', [db.programs, db.workouts, db.exercises, db.workoutExercises], async () => {
    const program = await createProgram(db, 'stretches', STARTER_PROGRAM_NAME, now);
    const library = await db.exercises.toArray();
    const workouts: [string, StarterExercise[]][] = [
      [STARTER_PROGRAM_NAME, STARTER_STRETCHES],
      [CHECK_WORKOUT_NAME, STARTER_CHECK],
    ];
    for (const [name, items] of workouts) {
      const workout = await addWorkout(db, program.id, name);
      for (const item of items) {
        const existing = library.find(
          (e) =>
            !e.archived &&
            e.measure === item.measure &&
            e.name.toLocaleLowerCase() === item.name.toLocaleLowerCase(),
        );
        const exercise =
          existing ??
          (await createExercise(db, {
            name: item.name,
            measure: item.measure,
            bodyweight: false,
            perSide: item.perSide,
          }));
        await addSlot(db, workout.id, exercise.id, {
          targetSets: item.targetSets,
          targetSeconds: item.targetSeconds,
          note: item.note,
        });
      }
    }
    return program;
  });
}

/** The flexibility check is due this long after the last one. */
export const CHECK_INTERVAL_MS = 28 * 24 * 60 * 60 * 1000;

export interface CheckStatus {
  due: boolean;
  /** When the last check was done (a finished session with a cm measurement). */
  last: EpochMs | null;
  /** The active program's workout that has cm exercises. */
  workoutId: Id;
}

/**
 * The monthly flexibility check reminder. Only when the active Stretches
 * program has a workout with a cm exercise in it.
 */
export async function flexibilityCheckStatus(db: GymDb, now: EpochMs = Date.now()): Promise<CheckStatus | null> {
  const program = await getActiveProgram(db, 'stretches');
  if (!program) return null;
  const cmExercises = new Set((await db.exercises.toArray()).filter((e) => e.measure === 'cm').map((e) => e.id));
  if (cmExercises.size === 0) return null;
  let workoutId: Id | null = null;
  for (const workout of await listWorkouts(db, program.id)) {
    if ((await listSlots(db, workout.id)).some((s) => cmExercises.has(s.exerciseId))) {
      workoutId = workout.id;
      break;
    }
  }
  if (!workoutId) return null;
  const logged = await db.sessionExercises.where('exerciseId').anyOf([...cmExercises]).toArray();
  const sessions = await db.sessions.bulkGet([...new Set(logged.map((se) => se.sessionId))]);
  let last: EpochMs | null = null;
  for (const s of sessions) {
    if (s?.finishedAt !== undefined && (last === null || s.startedAt > last)) last = s.startedAt;
  }
  return { due: last === null || now - last >= CHECK_INTERVAL_MS, last, workoutId };
}

// ---------------------------------------------------------------- Guided mode steps

export interface GuidedStep {
  set: SetLog;
  sessionExerciseId: Id;
  exerciseName: string;
  note: string;
  measure: Measure;
  side: Side | null;
  /** 1-based set number (per side). */
  setNumber: number;
  totalSets: number;
  /** For a timed hold: its length. Otherwise a "done" step. */
  holdSec?: number;
  /** For a "done" step: the amount to log if nothing else is entered. */
  suggested?: number;
}

/** A hold without a target or last time's value. */
export const DEFAULT_HOLD_SEC = 50;

/**
 * Every set of the session in order, as guided steps. A hold lasts what was
 * typed into the set, else last time's value (placeholder), else the target.
 */
export function guidedSteps(view: SessionView): GuidedStep[] {
  const steps: GuidedStep[] = [];
  for (const ex of view.exercises) {
    const measure = ex.exercise?.measure ?? 'reps';
    const field = amountFieldOf(measure);
    const sides = ex.sets.filter((s) => s.side === 'L').length;
    const totalSets = sides > 0 ? Math.max(sides, ex.sets.filter((s) => s.side === 'R').length) : ex.sets.length;
    ex.sets.forEach((set, i) => {
      const ordinal = sideOrdinal(ex.sets, i);
      const placeholder = placeholderFor(ex.previous, ordinal, set.side);
      const value = set[field] ?? placeholder?.[field];
      const base = {
        set,
        sessionExerciseId: ex.se.id,
        exerciseName: ex.se.exerciseName,
        note: ex.se.note,
        measure,
        side: set.side,
        setNumber: ordinal + 1,
        totalSets,
      };
      if (measure === 'seconds') {
        steps.push({ ...base, holdSec: Math.max(1, value ?? ex.se.targetSeconds ?? DEFAULT_HOLD_SEC) });
      } else {
        const target = measure === 'reps' ? (ex.se.repMax ?? ex.se.repMin) : undefined;
        steps.push({ ...base, suggested: value ?? target });
      }
    });
  }
  return steps;
}

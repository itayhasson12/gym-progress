// Weekly view (docs/spec.md, "Progress"): one summary per week (Sun–Sat),
// computed from the logs every time, never stored.

import type { GymDb } from '../db/db';
import type {
  BodyWeight,
  EpochMs,
  Exercise,
  Id,
  IsoDate,
  Measure,
  Photo,
  Run,
  Session,
  SessionExercise,
  SetLog,
  WeightUnit,
  WorkoutExercise,
  WorkoutKind,
} from '../db/types';
import { inUnit, roundForEntry } from '../lib/units';
import { addDays, jerusalemTime, weekStartDate } from '../lib/week';

export interface WeekSession {
  id: Id;
  kind: WorkoutKind;
  workoutName: string;
  startedAt: EpochMs;
}

/**
 * How an exercise went compared with the last earlier week the same workout
 * slot was done in. A today-only exercise has no slot and isn't compared.
 */
export type ExerciseChange =
  | { type: 'new' }
  | { type: 'todayOnly' }
  | { type: 'same'; since: IsoDate }
  /** Heavier or lighter top set, in the exercise's current unit. */
  | { type: 'weight'; deltaWeight: number; unit: WeightUnit; since: IsoDate }
  /** Same top weight; more or fewer reps (or seconds) over all sets, or best cm. */
  | { type: 'amount'; delta: number; since: IsoDate };

export interface WeekExercise {
  /**
   * What is compared across weeks: the workout slot (the first of its
   * "Start new program" copies), or `today:<exerciseId>` for today-only.
   */
  key: string;
  exerciseId: Id;
  name: string;
  /** The workout of the session shown (e.g. A1). */
  workoutName: string;
  kind: WorkoutKind;
  measure: Measure;
  bodyweight: boolean;
  /** The exercise's current unit: sets and changes are shown in it. */
  unit: WeightUnit;
  /** The week's best performance of it (when it was done more than once). */
  sessionId: Id;
  sets: SetLog[];
  change: ExerciseChange;
}

export interface WeekSummary {
  /** Sunday. */
  start: IsoDate;
  /** Saturday. */
  end: IsoDate;
  sessions: WeekSession[];
  exercises: WeekExercise[];
  bodyWeight: { kg: number; date: IsoDate; deltaKg?: number } | null;
  /** Newest first, in the week they were taken (not added). */
  photos: Photo[];
  /** Runs on that week's dates, oldest first. */
  runs: Run[];
  runKm: number;
  /** Exercises that went up / down vs their last earlier week. */
  up: number;
  down: number;
}

export interface WeeksInput {
  /** Finished sessions only. */
  sessions: Session[];
  /** Session id → kind and workout name. */
  sessionInfo: Map<Id, { kind: WorkoutKind; workoutName: string }>;
  sessionExercises: SessionExercise[];
  setLogs: SetLog[];
  exercises: Exercise[];
  /** Workout slots (archived ones too), to follow `clonedFromId`. */
  workoutExercises?: WorkoutExercise[];
  bodyWeights: BodyWeight[];
  photos: Photo[];
  runs: Run[];
  now: EpochMs;
}

const weekOfMoment = (ms: EpochMs): IsoDate => weekStartDate(ms);
const weekOfDate = (date: IsoDate): IsoDate => weekStartDate(jerusalemTime(date, 12));

interface Performance {
  week: IsoDate;
  startedAt: EpochMs;
  se: SessionExercise;
  sets: SetLog[];
  top: number;
  amount: number;
}

/**
 * Heaviest set (bodyweight or added load as 0 / ±weight) in `unit`, then total
 * reps or seconds. A cm measurement (flexibility check) counts its best value,
 * not a sum.
 */
function performanceOf(sets: SetLog[], measure: Measure, unit: WeightUnit): { top: number; amount: number } {
  const top = Math.max(...sets.map((s) => inUnit(s, unit).weight ?? 0));
  if (measure === 'cm') {
    const values = sets.map((s) => s.cm).filter((cm): cm is number => cm !== undefined);
    return { top, amount: values.length > 0 ? Math.max(...values) : 0 };
  }
  const amount = sets.reduce((sum, s) => sum + ((measure === 'seconds' ? s.seconds : s.reps) ?? 0), 0);
  return { top, amount };
}

const better = (a: Performance, b: Performance) => a.top > b.top || (a.top === b.top && a.amount > b.amount);
const round2 = (n: number) => Math.round(n * 100) / 100;

function changeOf(current: Performance, previous: Performance | undefined, unit: WeightUnit): ExerciseChange {
  if (!previous) return { type: 'new' };
  const since = previous.week;
  // Logs in the other unit are converted, so compare the way weights are shown
  // (1 decimal, or 2 for a typed 1.25): 20 kg then 44.1 lb is the same top set.
  const deltaWeight = roundForEntry(current.top - previous.top);
  if (deltaWeight !== 0) return { type: 'weight', deltaWeight, unit, since };
  const delta = round2(current.amount - previous.amount);
  if (delta !== 0) return { type: 'amount', delta, since };
  return { type: 'same', since };
}

/**
 * The slot a session exercise is compared by: its template slot followed back
 * through "Start new program" copies, so A1's bench in a new program still
 * compares with A1's bench in the old one. Today-only exercises (no slot)
 * aren't compared: `today:<exerciseId>`.
 */
function comparisonKey(se: SessionExercise, cloneSource: Map<Id, Id>): string {
  if (!se.workoutExerciseId) return `today:${se.exerciseId}`;
  let id = se.workoutExerciseId;
  const seen = new Set<Id>([id]);
  for (let next = cloneSource.get(id); next && !seen.has(next); next = cloneSource.get(id)) {
    seen.add(next);
    id = next;
  }
  return `slot:${id}`;
}

/**
 * Every week that has a finished session, a run, a body weight or a photo, newest
 * first. The current week is included once there's any data at all.
 */
export function buildWeeks(input: WeeksInput): WeekSummary[] {
  const exercises = new Map(input.exercises.map((e) => [e.id, e]));
  const sessions = new Map(input.sessions.map((s) => [s.id, s]));
  const setsBySe = new Map<Id, SetLog[]>();
  for (const set of input.setLogs) {
    const list = setsBySe.get(set.sessionExerciseId);
    if (list) list.push(set);
    else setsBySe.set(set.sessionExerciseId, [set]);
  }

  const cloneSource = new Map<Id, Id>();
  for (const slot of input.workoutExercises ?? []) if (slot.clonedFromId) cloneSource.set(slot.id, slot.clonedFromId);

  // Best performance per workout slot (same exercise in the same workout) per week.
  const byKey = new Map<string, Map<IsoDate, Performance>>();
  for (const se of input.sessionExercises) {
    const session = sessions.get(se.sessionId);
    const sets = setsBySe.get(se.id);
    if (!session || !sets || sets.length === 0) continue;
    const exercise = exercises.get(se.exerciseId);
    const measure = exercise?.measure ?? 'reps';
    const perf: Performance = {
      week: weekOfMoment(session.startedAt),
      startedAt: session.startedAt,
      se,
      sets: [...sets].sort((a, b) => (a.side ?? '').localeCompare(b.side ?? '') || a.setIndex - b.setIndex),
      ...performanceOf(sets, measure, exercise?.weightUnit ?? 'kg'),
    };
    const key = comparisonKey(se, cloneSource);
    let weeks = byKey.get(key);
    if (!weeks) byKey.set(key, (weeks = new Map()));
    const best = weeks.get(perf.week);
    if (!best || better(perf, best)) weeks.set(perf.week, perf);
  }

  const weekStarts = new Set<IsoDate>();
  for (const s of input.sessions) weekStarts.add(weekOfMoment(s.startedAt));
  for (const b of input.bodyWeights) weekStarts.add(weekOfDate(b.date));
  for (const p of input.photos) weekStarts.add(weekOfMoment(p.takenAt));
  for (const r of input.runs) weekStarts.add(weekOfDate(r.date));
  if (weekStarts.size > 0) weekStarts.add(weekOfMoment(input.now));

  const bodyWeights = [...input.bodyWeights].sort((a, b) => a.date.localeCompare(b.date));

  const weeks: WeekSummary[] = [...weekStarts]
    .sort((a, b) => b.localeCompare(a))
    .map((start) => {
      const end = addDays(start, 6);

      const weekSessions = input.sessions
        .filter((s) => weekOfMoment(s.startedAt) === start)
        .sort((a, b) => a.startedAt - b.startedAt)
        .map((s): WeekSession => {
          const info = input.sessionInfo.get(s.id);
          return { id: s.id, kind: info?.kind ?? 'weights', workoutName: info?.workoutName ?? 'Workout', startedAt: s.startedAt };
        });

      const weekExercises: WeekExercise[] = [];
      for (const [key, perWeek] of byKey) {
        const current = perWeek.get(start);
        if (!current) continue;
        const previousWeek = [...perWeek.keys()].filter((w) => w < start).sort().pop();
        const exerciseId = current.se.exerciseId;
        const exercise = exercises.get(exerciseId);
        const unit = exercise?.weightUnit ?? 'kg';
        weekExercises.push({
          key,
          exerciseId,
          name: current.se.exerciseName,
          workoutName: input.sessionInfo.get(current.se.sessionId)?.workoutName ?? 'Workout',
          kind: input.sessionInfo.get(current.se.sessionId)?.kind ?? 'weights',
          measure: exercise?.measure ?? 'reps',
          bodyweight: exercise?.bodyweight ?? false,
          unit,
          sessionId: current.se.sessionId,
          sets: current.sets,
          change: key.startsWith('today:')
            ? { type: 'todayOnly' }
            : changeOf(current, previousWeek ? perWeek.get(previousWeek) : undefined, unit),
        });
      }
      // In the order they were done.
      const orderKey = (e: WeekExercise) => {
        const firstSe = byKey.get(e.key)!.get(start)!;
        return [firstSe.startedAt, firstSe.se.order] as const;
      };
      weekExercises.sort((a, b) => {
        const [ta, oa] = orderKey(a);
        const [tb, ob] = orderKey(b);
        return ta - tb || oa - ob;
      });

      const inWeek = bodyWeights.filter((b) => weekOfDate(b.date) === start);
      const entry = inWeek[inWeek.length - 1];
      const before = bodyWeights.filter((b) => b.date < start).pop();
      const bodyWeight = entry
        ? { kg: entry.kg, date: entry.date, ...(before && { deltaKg: round2(entry.kg - before.kg) }) }
        : null;

      const photos = input.photos.filter((p) => weekOfMoment(p.takenAt) === start).sort((a, b) => b.takenAt - a.takenAt);

      const runs = input.runs
        .filter((r) => weekOfDate(r.date) === start)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.enteredAt ?? 0) - (b.enteredAt ?? 0));

      const isUp = (c: ExerciseChange) => (c.type === 'weight' && c.deltaWeight > 0) || (c.type === 'amount' && c.delta > 0);
      const isDown = (c: ExerciseChange) =>
        (c.type === 'weight' && c.deltaWeight < 0) || (c.type === 'amount' && c.delta < 0);

      return {
        start,
        end,
        sessions: weekSessions,
        exercises: weekExercises,
        bodyWeight,
        photos,
        runs,
        runKm: Math.round(runs.reduce((km, r) => km + r.distanceKm, 0) * 100) / 100,
        up: weekExercises.filter((e) => isUp(e.change)).length,
        down: weekExercises.filter((e) => isDown(e.change)).length,
      };
    });

  return weeks;
}

/** Reads every finished session and its sets, body weights, photos and runs (the weekly view's and stats' input). */
export async function readHistory(db: GymDb, now: EpochMs = Date.now()): Promise<WeeksInput> {
  const [allSessions, workouts, programs, sessionExercises, setLogs, exercises, workoutExercises, bodyWeights, photos, runs] = await Promise.all([
    db.sessions.toArray(),
    db.workouts.toArray(),
    db.programs.toArray(),
    db.sessionExercises.toArray(),
    db.setLogs.toArray(),
    db.exercises.toArray(),
    db.workoutExercises.toArray(),
    db.bodyWeights.toArray(),
    db.photos.toArray(),
    db.runs.toArray(),
  ]);
  const sessions = allSessions.filter((s) => s.finishedAt !== undefined);
  const finished = new Set(sessions.map((s) => s.id));
  const workoutById = new Map(workouts.map((w) => [w.id, w]));
  const programById = new Map(programs.map((p) => [p.id, p]));
  const sessionInfo = new Map<Id, { kind: WorkoutKind; workoutName: string }>();
  for (const s of sessions) {
    const workout = workoutById.get(s.workoutId);
    const program = workout && programById.get(workout.programId);
    sessionInfo.set(s.id, { kind: program?.kind ?? 'weights', workoutName: workout?.name ?? 'Workout' });
  }
  return {
    sessions,
    sessionInfo,
    sessionExercises: sessionExercises.filter((se) => finished.has(se.sessionId)),
    setLogs: setLogs.filter((s) => finished.has(s.sessionId)),
    exercises,
    workoutExercises,
    bodyWeights,
    photos,
    runs,
    now,
  };
}

/** Reads what the weekly view needs and builds it. */
export async function loadWeeks(db: GymDb, now: EpochMs = Date.now()): Promise<WeekSummary[]> {
  return buildWeeks(await readHistory(db, now));
}

/** The summary of the week that starts on `start`, or null when it has no data. */
export async function loadWeek(db: GymDb, start: IsoDate, now: EpochMs = Date.now()): Promise<WeekSummary | null> {
  return (await loadWeeks(db, now)).find((w) => w.start === start) ?? null;
}

/** The week that closed most recently (the one before the current week). */
export function lastClosedWeekStart(now: EpochMs = Date.now()): IsoDate {
  return addDays(weekStartDate(now), -7);
}

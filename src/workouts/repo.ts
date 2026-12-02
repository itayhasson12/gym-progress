// Data operations for the generic workout feature (Weights, Abs, Stretches).
// Every function takes the database first so tests can use their own.
//
// Rules (docs/spec.md):
// - Finished sessions are history: nothing here edits them. The exceptions,
//   asked for by the user: deleting one outright (deleteFinishedSession), and
//   relabelling an exercise's sets kg ↔ lb without changing the numbers
//   (relabelSetUnits).
// - A session starts only from an explicit Start. Its sets begin empty; the
//   previous session's values are placeholders until the set is ticked.
// - Finishing drops unticked sets and exercises with no ticked sets. A session
//   with nothing ticked is discarded, never saved.

import { noteDeletedSinceBackup } from '../backup/backup';
import type { GymDb } from '../db/db';
import { newId } from '../db/ids';
import { getMeta } from '../db/meta';
import type {
  EpochMs,
  Exercise,
  Id,
  Measure,
  Program,
  Session,
  SessionExercise,
  SetLog,
  Side,
  WeightUnit,
  Workout,
  WorkoutExercise,
  WorkoutKind,
} from '../db/types';
import { amountFieldOf } from '../lib/format';
import { convertWeight, roundForEntry } from '../lib/units';

export const DEFAULT_REST_SEC = 90;
/** An open session with no activity for this long is closed automatically. */
export const STALE_SESSION_MS = 12 * 60 * 60 * 1000;
const DEFAULT_TODAY_ONLY_SETS = 3;

const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;

function nextOrder(rows: { order: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.order + 1), 0);
}

/** Moves one item up or down among the visible ones and renumbers them 0..n-1. */
function reorder<T extends { id: Id; order: number }>(rows: T[], id: Id, delta: -1 | 1): T[] | null {
  const sorted = [...rows].sort(byOrder);
  const from = sorted.findIndex((row) => row.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= sorted.length) return null;
  const [moved] = sorted.splice(from, 1);
  sorted.splice(to, 0, moved!);
  return sorted.map((row, order) => ({ ...row, order }));
}

// ---------------------------------------------------------------- Programs

export async function getActiveProgram(db: GymDb, kind: WorkoutKind): Promise<Program | null> {
  const programs = await db.programs.where('kind').equals(kind).toArray();
  return programs.find((program) => program.active) ?? null;
}

/** All programs of a kind, newest first. */
export async function listPrograms(db: GymDb, kind: WorkoutKind): Promise<Program[]> {
  const programs = await db.programs.where('kind').equals(kind).toArray();
  return programs.sort((a, b) => b.createdAt - a.createdAt);
}

export async function createProgram(
  db: GymDb,
  kind: WorkoutKind,
  name: string,
  now: EpochMs = Date.now(),
): Promise<Program> {
  return db.transaction('rw', db.programs, async () => {
    if (await getActiveProgram(db, kind)) throw new Error('There is already an active program.');
    const program: Program = { id: newId(), name: name.trim(), kind, active: true, createdAt: now };
    await db.programs.add(program);
    return program;
  });
}

export async function renameProgram(db: GymDb, id: Id, name: string): Promise<void> {
  await db.programs.update(id, { name: name.trim() });
}

/**
 * "Start new program": archives the given program and makes an editable copy
 * of its current workouts and exercise slots (targets, rest, notes). Each
 * copied slot remembers its source so prefill keeps working.
 */
export async function startNewProgram(
  db: GymDb,
  fromProgramId: Id,
  name: string,
  now: EpochMs = Date.now(),
): Promise<Program> {
  return db.transaction('rw', [db.programs, db.workouts, db.workoutExercises], async () => {
    const old = await db.programs.get(fromProgramId);
    if (!old) throw new Error('Program not found.');
    if (!old.active) throw new Error('Only the active program can be copied.');

    const program: Program = { id: newId(), name: name.trim(), kind: old.kind, active: true, createdAt: now };
    await db.programs.update(old.id, { active: false, archivedAt: now });
    await db.programs.add(program);

    const workouts = await listWorkouts(db, old.id);
    for (const [order, workout] of workouts.entries()) {
      const copy: Workout = { id: newId(), programId: program.id, name: workout.name, order, archived: false };
      await db.workouts.add(copy);
      const slots = await listSlots(db, workout.id);
      await db.workoutExercises.bulkAdd(
        slots.map((slot, slotOrder) => ({
          ...slot,
          id: newId(),
          workoutId: copy.id,
          order: slotOrder,
          clonedFromId: slot.id,
        })),
      );
    }
    return program;
  });
}

// ---------------------------------------------------------------- Workouts

/** A program's workouts in order. Archived ones only when asked for. */
export async function listWorkouts(
  db: GymDb,
  programId: Id,
  which: 'active' | 'archived' = 'active',
): Promise<Workout[]> {
  const workouts = await db.workouts.where('programId').equals(programId).toArray();
  return workouts.filter((w) => w.archived === (which === 'archived')).sort(byOrder);
}

export async function addWorkout(db: GymDb, programId: Id, name: string): Promise<Workout> {
  return db.transaction('rw', db.workouts, async () => {
    const all = await db.workouts.where('programId').equals(programId).toArray();
    const workout: Workout = {
      id: newId(),
      programId,
      name: name.trim(),
      order: nextOrder(all),
      archived: false,
    };
    await db.workouts.add(workout);
    return workout;
  });
}

export async function renameWorkout(db: GymDb, id: Id, name: string): Promise<void> {
  await db.workouts.update(id, { name: name.trim() });
}

export async function moveWorkout(db: GymDb, id: Id, delta: -1 | 1): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(id);
    if (!workout) return;
    const moved = reorder(await listWorkouts(db, workout.programId), id, delta);
    if (moved) await db.workouts.bulkPut(moved);
  });
}

/** Hides a workout. Its sessions stay in history. */
export async function archiveWorkout(db: GymDb, id: Id): Promise<void> {
  await db.workouts.update(id, { archived: true });
}

export async function restoreWorkout(db: GymDb, id: Id): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(id);
    if (!workout) return;
    const all = await db.workouts.where('programId').equals(workout.programId).toArray();
    await db.workouts.update(id, { archived: false, order: nextOrder(all) });
  });
}

// ---------------------------------------------------------------- Exercises (global library)

export async function listExercises(db: GymDb): Promise<Exercise[]> {
  const all = await db.exercises.toArray();
  return all.filter((e) => !e.archived).sort((a, b) => a.name.localeCompare(b.name));
}

export interface NewExercise {
  name: string;
  measure: Measure;
  bodyweight: boolean;
  /** Targets apply to each side; sets are logged per side (stretches). */
  perSide?: boolean;
  /** Default 'kg'. */
  weightUnit?: WeightUnit;
}

export async function createExercise(db: GymDb, input: NewExercise): Promise<Exercise> {
  const exercise: Exercise = {
    id: newId(),
    name: input.name.trim(),
    measure: input.measure,
    perSide: input.perSide ?? false,
    bodyweight: input.bodyweight,
    weightUnit: input.weightUnit ?? 'kg',
    archived: false,
  };
  await db.exercises.add(exercise);
  return exercise;
}

/**
 * Renames the exercise everywhere from now on. Past sessions keep the name they
 * were logged with. Switching weightUnit only changes how weights are shown and
 * which unit new sets are saved in: logged sets keep their own unit.
 */
export async function updateExercise(
  db: GymDb,
  id: Id,
  patch: Partial<Pick<Exercise, 'name' | 'bodyweight' | 'perSide' | 'weightUnit'>>,
): Promise<void> {
  await db.exercises.update(id, patch.name === undefined ? patch : { ...patch, name: patch.name.trim() });
}

/**
 * How many logged sets with a weight of this exercise are labelled with
 * another unit than `unit` (e.g. kg from before units existed).
 */
export async function countSetsNotIn(db: GymDb, exerciseId: Id, unit: WeightUnit): Promise<number> {
  return db.setLogs
    .where('exerciseId')
    .equals(exerciseId)
    .filter((s) => s.weight !== null && s.unit !== unit)
    .count();
}

/**
 * "Past sets were in lb": relabels every logged set of an exercise to `unit`,
 * keeping each number exactly as it is (no conversion), and makes it the
 * exercise's unit. For history the v1 → v2 upgrade labelled kg although the
 * machine was in lb. The one edit to history allowed besides deletions
 * (CLAUDE.md); only the `unit` field changes. Returns how many sets with a
 * weight were relabelled.
 */
export async function relabelSetUnits(db: GymDb, exerciseId: Id, unit: WeightUnit): Promise<number> {
  return db.transaction('rw', [db.setLogs, db.exercises], async () => {
    const sets = await db.setLogs.where('exerciseId').equals(exerciseId).toArray();
    const other = sets.filter((s) => s.unit !== unit);
    for (const set of other) await db.setLogs.update(set.id, { unit });
    await db.exercises.update(exerciseId, { weightUnit: unit });
    return other.filter((s) => s.weight !== null).length;
  });
}

// ---------------------------------------------------------------- Template slots

export async function listSlots(db: GymDb, workoutId: Id): Promise<WorkoutExercise[]> {
  const slots = await db.workoutExercises.where('workoutId').equals(workoutId).toArray();
  return slots.filter((s) => !s.archived).sort(byOrder);
}

export type SlotTarget = Pick<
  WorkoutExercise,
  'targetSets' | 'repMin' | 'repMax' | 'targetSeconds' | 'restSec' | 'note'
>;

export async function addSlot(
  db: GymDb,
  workoutId: Id,
  exerciseId: Id,
  target: SlotTarget,
): Promise<WorkoutExercise> {
  return db.transaction('rw', db.workoutExercises, async () => {
    const all = await db.workoutExercises.where('workoutId').equals(workoutId).toArray();
    const slot: WorkoutExercise = withoutUndefined({
      id: newId(),
      workoutId,
      exerciseId,
      order: nextOrder(all),
      ...target,
      archived: false,
    });
    await db.workoutExercises.add(slot);
    return slot;
  });
}

/** Edits a template slot. Affects future sessions only. */
export async function updateSlot(db: GymDb, id: Id, target: SlotTarget): Promise<void> {
  const slot = await db.workoutExercises.get(id);
  if (!slot) return;
  // put (not update) so a cleared optional field (e.g. repMax) is really removed.
  const next: WorkoutExercise = { ...slot, ...target };
  for (const key of ['repMin', 'repMax', 'targetSeconds', 'restSec'] as const) {
    if (target[key] === undefined) delete next[key];
  }
  await db.workoutExercises.put(next);
}

export async function moveSlot(db: GymDb, id: Id, delta: -1 | 1): Promise<void> {
  await db.transaction('rw', db.workoutExercises, async () => {
    const slot = await db.workoutExercises.get(id);
    if (!slot) return;
    const moved = reorder(await listSlots(db, slot.workoutId), id, delta);
    if (moved) await db.workoutExercises.bulkPut(moved);
  });
}

/** Removes an exercise from the template. Its history stays. */
export async function archiveSlot(db: GymDb, id: Id): Promise<void> {
  await db.workoutExercises.update(id, { archived: true });
}

// ---------------------------------------------------------------- Deleting mistakes
//
// Only things that were never logged can be deleted: no session points at
// them, so no history is lost. Everything else can only be archived.

/** True if a session was ever logged from this slot (or one is in progress). */
export async function slotHasHistory(db: GymDb, slotId: Id): Promise<boolean> {
  return (await db.sessionExercises.where('workoutExerciseId').equals(slotId).count()) > 0;
}

/** True if a session of this workout was ever started (including one in progress). */
async function workoutHasHistory(db: GymDb, workoutId: Id): Promise<boolean> {
  if ((await db.sessions.where('workoutId').equals(workoutId).count()) > 0) return true;
  const slots = await db.workoutExercises.where('workoutId').equals(workoutId).toArray();
  for (const slot of slots) if (await slotHasHistory(db, slot.id)) return true;
  return false;
}

export async function canDeleteWorkout(db: GymDb, workoutId: Id): Promise<boolean> {
  return !(await workoutHasHistory(db, workoutId));
}

export async function canDeleteProgram(db: GymDb, programId: Id): Promise<boolean> {
  const workouts = await db.workouts.where('programId').equals(programId).toArray();
  for (const workout of workouts) if (await workoutHasHistory(db, workout.id)) return false;
  return true;
}

/** Deletes a library exercise nothing uses anymore (no slot, no log). */
export async function deleteExerciseIfUnused(db: GymDb, exerciseId: Id): Promise<void> {
  await db.transaction('rw', [db.exercises, db.workoutExercises, db.sessionExercises, db.setLogs], async () => {
    const used =
      (await db.workoutExercises.where('exerciseId').equals(exerciseId).count()) > 0 ||
      (await db.sessionExercises.where('exerciseId').equals(exerciseId).count()) > 0 ||
      (await db.setLogs.where('exerciseId').equals(exerciseId).count()) > 0;
    if (!used) await db.exercises.delete(exerciseId);
  });
}

/**
 * Removes slots for good. Slots copied from them by "Start new program" are
 * pointed at what these were copied from, so prefill history stays linked.
 */
async function removeSlots(db: GymDb, slots: WorkoutExercise[]): Promise<void> {
  const ids = new Set(slots.map((s) => s.id));
  const copies = await db.workoutExercises.filter((s) => s.clonedFromId !== undefined && ids.has(s.clonedFromId)).toArray();
  for (const copy of copies) {
    let source = slots.find((s) => s.id === copy.clonedFromId)?.clonedFromId;
    while (source && ids.has(source)) source = slots.find((s) => s.id === source)?.clonedFromId;
    const next = { ...copy };
    if (source) next.clonedFromId = source;
    else delete next.clonedFromId;
    await db.workoutExercises.put(next);
  }
  await db.workoutExercises.bulkDelete([...ids]);
  for (const exerciseId of new Set(slots.map((s) => s.exerciseId))) await deleteExerciseIfUnused(db, exerciseId);
}

const DELETE_TABLES = (db: GymDb) => [
  db.programs,
  db.workouts,
  db.exercises,
  db.workoutExercises,
  db.sessions,
  db.sessionExercises,
  db.setLogs,
];

/** Deletes an exercise slot that was never logged (and its exercise, if now unused). */
export async function deleteSlot(db: GymDb, slotId: Id): Promise<void> {
  await db.transaction('rw', DELETE_TABLES(db), async () => {
    const slot = await db.workoutExercises.get(slotId);
    if (!slot) return;
    if (await slotHasHistory(db, slotId)) throw new Error('This exercise has logged sessions, so it can only be removed (archived).');
    await removeSlots(db, [slot]);
  });
}

/** Deletes a workout that was never started, with its exercise slots. */
export async function deleteWorkout(db: GymDb, workoutId: Id): Promise<void> {
  await db.transaction('rw', DELETE_TABLES(db), async () => {
    if (await workoutHasHistory(db, workoutId)) throw new Error('This workout has logged sessions, so it can only be archived.');
    await removeSlots(db, await db.workoutExercises.where('workoutId').equals(workoutId).toArray());
    await db.workouts.delete(workoutId);
  });
}

/**
 * Deletes a program none of whose workouts was ever started. If it was the
 * active one (e.g. "Start new program" by mistake), the most recently archived
 * program of that kind becomes active again. Returns that program, if any.
 */
export async function deleteProgram(db: GymDb, programId: Id): Promise<Program | null> {
  return db.transaction('rw', DELETE_TABLES(db), async () => {
    const program = await db.programs.get(programId);
    if (!program) return null;
    if (!(await canDeleteProgram(db, programId))) {
      throw new Error('This program has logged sessions, so it can only be archived.');
    }
    const workouts = await db.workouts.where('programId').equals(programId).toArray();
    for (const workout of workouts) {
      await removeSlots(db, await db.workoutExercises.where('workoutId').equals(workout.id).toArray());
    }
    await db.workouts.bulkDelete(workouts.map((w) => w.id));
    await db.programs.delete(programId);
    if (!program.active) return null;
    const previous = (await db.programs.where('kind').equals(program.kind).toArray())
      .filter((p) => !p.active && p.archivedAt !== undefined)
      .sort((a, b) => b.archivedAt! - a.archivedAt!)[0];
    if (!previous) return null;
    const { archivedAt: _, ...reactivated } = previous;
    await db.programs.put({ ...reactivated, active: true });
    return { ...reactivated, active: true };
  });
}

function withoutUndefined<T extends object>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T;
}

// ---------------------------------------------------------------- Previous sets (placeholders)

export interface PreviousSets {
  sessionId: Id;
  startedAt: EpochMs;
  sets: SetLog[];
}

/** The ids of a slot and the slots it was cloned from, newest first. */
async function slotLineage(db: GymDb, slotId: Id): Promise<Id[]> {
  const ids: Id[] = [];
  let current: Id | undefined = slotId;
  while (current && !ids.includes(current) && ids.length < 100) {
    ids.push(current);
    current = (await db.workoutExercises.get(current))?.clonedFromId;
  }
  return ids;
}

async function latestFinished(
  db: GymDb,
  candidates: SessionExercise[],
  excludeSessionId: Id | undefined,
  before: EpochMs,
): Promise<PreviousSets | null> {
  const relevant = candidates.filter((se) => se.sessionId !== excludeSessionId);
  if (relevant.length === 0) return null;
  const sessions = await db.sessions.bulkGet(relevant.map((se) => se.sessionId));
  const ranked = relevant
    .map((se, i) => ({ se, session: sessions[i] }))
    .filter(
      (x): x is { se: SessionExercise; session: Session } =>
        x.session?.finishedAt !== undefined && x.session.startedAt < before,
    )
    .sort((a, b) => b.session.startedAt - a.session.startedAt);
  for (const { se, session } of ranked) {
    const sets = await db.setLogs.where('sessionExerciseId').equals(se.id).toArray();
    if (sets.length > 0) {
      return { sessionId: session.id, startedAt: session.startedAt, sets: sets.sort((a, b) => a.setIndex - b.setIndex) };
    }
  }
  return null;
}

/**
 * What was done last time, shown as placeholders: the last finished session of
 * this template slot (following "Start new program" copies back), otherwise
 * the last finished session of the exercise anywhere, otherwise nothing.
 * Only sessions that started before `before` count, so a past session being
 * logged later gets the session before it, not a newer one.
 */
export async function previousSets(
  db: GymDb,
  target: { workoutExerciseId: Id | null; exerciseId: Id },
  excludeSessionId?: Id,
  before: EpochMs = Number.POSITIVE_INFINITY,
): Promise<PreviousSets | null> {
  if (target.workoutExerciseId) {
    const lineage = await slotLineage(db, target.workoutExerciseId);
    const sameSlot = await db.sessionExercises.where('workoutExerciseId').anyOf(lineage).toArray();
    const found = await latestFinished(db, sameSlot, excludeSessionId, before);
    if (found) return found;
  }
  const anywhere = await db.sessionExercises.where('exerciseId').equals(target.exerciseId).toArray();
  return latestFinished(db, anywhere, excludeSessionId, before);
}

/**
 * The placeholder for the n-th set (0-based) of a side: the same set last time,
 * else last time's final set. Per-side exercises match on side (falling back to
 * all of last time's sets if it had none of that side).
 */
export function placeholderFor(
  previous: PreviousSets | null,
  ordinal: number,
  side: Side | null = null,
): SetLog | undefined {
  if (!previous || previous.sets.length === 0) return undefined;
  const sameSide = side === null ? [] : previous.sets.filter((s) => s.side === side);
  const candidates = sameSide.length > 0 ? sameSide : previous.sets;
  return candidates[ordinal] ?? candidates[candidates.length - 1];
}

// ---------------------------------------------------------------- Sessions

async function kindOfWorkout(db: GymDb, workoutId: Id): Promise<WorkoutKind | undefined> {
  const workout = await db.workouts.get(workoutId);
  return workout ? (await db.programs.get(workout.programId))?.kind : undefined;
}

/** Sessions that have been started and not finished, newest first. */
export async function listOpenSessions(db: GymDb): Promise<Session[]> {
  const sessions = await db.sessions.orderBy('startedAt').reverse().toArray();
  return sessions.filter((s) => s.finishedAt === undefined);
}

/** The in-progress session of this kind (at most one), if any. */
export async function getOpenSession(db: GymDb, kind: WorkoutKind): Promise<Session | null> {
  for (const session of await listOpenSessions(db)) {
    if ((await kindOfWorkout(db, session.workoutId)) === kind) return session;
  }
  return null;
}

function emptySet(se: SessionExercise, setIndex: number, unit: WeightUnit, side: Side | null = null): SetLog {
  return {
    id: newId(),
    sessionExerciseId: se.id,
    sessionId: se.sessionId,
    exerciseId: se.exerciseId,
    setIndex,
    weight: null,
    unit,
    side,
  };
}

/** `count` empty sets from `firstIndex` on; per side, each set is an L row then an R row. */
function emptySets(
  se: SessionExercise,
  count: number,
  exercise: Exercise | undefined,
  firstIndex = 0,
  perSide = exercise?.perSide ?? false,
): SetLog[] {
  const unit = unitOf(exercise);
  const rows: SetLog[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    if (perSide) {
      rows.push(emptySet(se, firstIndex + rows.length, unit, 'L'));
      rows.push(emptySet(se, firstIndex + rows.length, unit, 'R'));
    } else {
      rows.push(emptySet(se, firstIndex + i, unit));
    }
  }
  return rows;
}

/** The unit an exercise's new sets are saved in and its weights are shown in. */
export function unitOf(exercise: Pick<Exercise, 'weightUnit'> | undefined): WeightUnit {
  return exercise?.weightUnit ?? 'kg';
}

/** How many earlier rows of a set list have the same side as row i (its set number − 1). */
export function sideOrdinal(sets: Pick<SetLog, 'side'>[], i: number): number {
  return sets.slice(0, i).filter((s) => s.side === sets[i]?.side).length;
}

/**
 * Starts a session of a workout: snapshots each template slot into the session
 * and creates its empty sets (the target number of them).
 * With `pastDay` (a moment on an earlier day), it's a past session logged
 * after the fact: dated that day, with no rest timer, saved on that day.
 */
export async function startSession(
  db: GymDb,
  workoutId: Id,
  now: EpochMs = Date.now(),
  pastDay?: EpochMs,
): Promise<Session> {
  if (pastDay !== undefined && !(pastDay <= now)) throw new Error("A past session can't be in the future.");
  return db.transaction(
    'rw',
    [db.programs, db.workouts, db.exercises, db.workoutExercises, db.sessions, db.sessionExercises, db.setLogs],
    async () => {
      const kind = await kindOfWorkout(db, workoutId);
      if (!kind) throw new Error('Workout not found.');
      if (await getOpenSession(db, kind)) throw new Error('Another session is still in progress.');

      const session: Session =
        pastDay === undefined
          ? { id: newId(), workoutId, startedAt: now, note: '' }
          : { id: newId(), workoutId, startedAt: pastDay, note: '', loggedAt: now };
      await db.sessions.add(session);

      const slots = await listSlots(db, workoutId);
      const exercises = await db.exercises.bulkGet(slots.map((s) => s.exerciseId));
      const sessionExercises: SessionExercise[] = slots.map((slot, order) =>
        withoutUndefined({
          id: newId(),
          sessionId: session.id,
          exerciseId: slot.exerciseId,
          workoutExerciseId: slot.id,
          exerciseName: exercises[order]?.name ?? '',
          order,
          targetSets: slot.targetSets,
          repMin: slot.repMin,
          repMax: slot.repMax,
          targetSeconds: slot.targetSeconds,
          restSec: slot.restSec,
          note: slot.note,
        }),
      );
      await db.sessionExercises.bulkAdd(sessionExercises);
      await db.setLogs.bulkAdd(
        sessionExercises.flatMap((se, i) => emptySets(se, se.targetSets ?? 1, exercises[i])),
      );
      return session;
    },
  );
}

async function requireOpen(db: GymDb, sessionId: Id): Promise<Session> {
  const session = await db.sessions.get(sessionId);
  if (!session) throw new Error('Session not found.');
  if (session.finishedAt !== undefined) throw new Error('This session is finished and can no longer be changed.');
  return session;
}

async function openSetOf(db: GymDb, setId: Id): Promise<SetLog> {
  const set = await db.setLogs.get(setId);
  if (!set) throw new Error('Set not found.');
  await requireOpen(db, set.sessionId);
  return set;
}

export type SetValues = Pick<SetLog, 'weight' | 'unit' | 'reps' | 'seconds' | 'cm'>;

/**
 * Changes a set's weight, typed in the exercise's current unit. Like the notes
 * routine ("one weight for all sets"), later unticked sets that had the same
 * weight follow along.
 */
export async function setWeight(db: GymDb, setId: Id, weight: number | null): Promise<void> {
  await db.transaction('rw', [db.sessions, db.setLogs, db.exercises], async () => {
    const set = await openSetOf(db, setId);
    const unit = unitOf(await db.exercises.get(set.exerciseId));
    const later = (await db.setLogs.where('sessionExerciseId').equals(set.sessionExerciseId).toArray()).filter(
      (s) => s.setIndex > set.setIndex && s.doneAt === undefined && s.weight === set.weight && s.unit === set.unit,
    );
    await db.setLogs.update(setId, { weight, unit });
    for (const s of later) await db.setLogs.update(s.id, { weight, unit });
  });
}

/** Sets reps, seconds or cm; undefined = empty field. */
export async function setAmount(
  db: GymDb,
  setId: Id,
  field: 'reps' | 'seconds' | 'cm',
  value: number | undefined,
): Promise<void> {
  await db.transaction('rw', [db.sessions, db.setLogs], async () => {
    await openSetOf(db, setId);
    await db.setLogs.update(setId, { [field]: value });
  });
}

/**
 * Ticks a set done. Empty fields take the placeholder (last time's values), so
 * repeating last week is a single tap. For bodyweight exercises an added load
 * of 0 means plain bodyweight (null). Returns false if there's no amount to log.
 */
export async function tickSet(
  db: GymDb,
  setId: Id,
  placeholder: SetValues | undefined,
  now: EpochMs = Date.now(),
): Promise<boolean> {
  return db.transaction('rw', [db.sessions, db.setLogs, db.exercises], async () => {
    const set = await openSetOf(db, setId);
    const exercise = await db.exercises.get(set.exerciseId);
    const amountField = amountFieldOf(exercise?.measure ?? 'reps');
    const amount = set[amountField] ?? placeholder?.[amountField];
    if (amount === undefined) return false;

    // A typed weight is kept exactly as entered. An empty one takes last time's
    // in the exercise's current unit: converted and rounded the way it was
    // shown, when last time was in the other unit.
    let weight = set.weight;
    let unit = set.unit;
    if (weight === null && placeholder && placeholder.weight !== null) {
      unit = unitOf(exercise);
      weight =
        placeholder.unit === unit
          ? placeholder.weight
          : roundForEntry(convertWeight(placeholder.weight, placeholder.unit, unit));
    }
    if (exercise?.bodyweight && weight === 0) weight = null;
    await db.setLogs.update(setId, { weight, unit, [amountField]: amount, doneAt: now });
    return true;
  });
}

/**
 * Logs a set with what was actually done and ticks it (Stretches guided mode:
 * the seconds really held, at the moment the hold ended).
 */
export async function completeSet(
  db: GymDb,
  setId: Id,
  field: 'reps' | 'seconds' | 'cm',
  value: number,
  doneAt: EpochMs = Date.now(),
): Promise<void> {
  await db.transaction('rw', [db.sessions, db.setLogs], async () => {
    await openSetOf(db, setId);
    await db.setLogs.update(setId, { [field]: value, doneAt });
  });
}

export async function untickSet(db: GymDb, setId: Id): Promise<void> {
  await db.transaction('rw', [db.sessions, db.setLogs], async () => {
    await openSetOf(db, setId);
    await db.setLogs.update(setId, { doneAt: undefined });
  });
}

export async function addSet(db: GymDb, sessionExerciseId: Id): Promise<void> {
  await db.transaction('rw', [db.sessions, db.sessionExercises, db.setLogs, db.exercises], async () => {
    const se = await db.sessionExercises.get(sessionExerciseId);
    if (!se) return;
    await requireOpen(db, se.sessionId);
    const sets = await db.setLogs.where('sessionExerciseId').equals(se.id).toArray();
    const last = sets.sort((a, b) => a.setIndex - b.setIndex).at(-1);
    const exercise = await db.exercises.get(se.exerciseId);
    const perSide = last ? last.side !== null : (exercise?.perSide ?? false);
    const added = emptySets(se, 1, exercise, (last?.setIndex ?? -1) + 1, perSide);
    // Carry the weight forward, like a new line in the notes.
    if (last) {
      for (const set of added) {
        set.weight = last.weight;
        set.unit = last.unit;
      }
    }
    await db.setLogs.bulkAdd(added);
  });
}

/** The rows of an exercise's last set: one row, or the L/R pair of a per-side one. */
export function lastSetRows(sets: SetLog[]): SetLog[] {
  const sorted = [...sets].sort((a, b) => a.setIndex - b.setIndex);
  const last = sorted.at(-1);
  if (!last) return [];
  const before = sorted.at(-2);
  return last.side === 'R' && before?.side === 'L' ? [before, last] : [last];
}

/**
 * Removes the last set (both sides of a per-side one) of an exercise in an
 * open session, unless it's ticked or the only one.
 */
export async function removeLastSet(db: GymDb, sessionExerciseId: Id): Promise<void> {
  await db.transaction('rw', [db.sessions, db.sessionExercises, db.setLogs], async () => {
    const se = await db.sessionExercises.get(sessionExerciseId);
    if (!se) return;
    await requireOpen(db, se.sessionId);
    const sets = await db.setLogs.where('sessionExerciseId').equals(se.id).toArray();
    const rows = lastSetRows(sets);
    if (rows.length === sets.length || rows.some((s) => s.doneAt !== undefined)) return;
    await db.setLogs.bulkDelete(rows.map((s) => s.id));
  });
}

/**
 * Edits the rest time or exercise note during a session. Updates this
 * session's copy and the template slot, so it carries over to next time.
 */
export async function updateSessionExercise(
  db: GymDb,
  sessionExerciseId: Id,
  patch: { restSec?: number; note?: string },
): Promise<void> {
  await db.transaction('rw', [db.sessions, db.sessionExercises, db.workoutExercises], async () => {
    const se = await db.sessionExercises.get(sessionExerciseId);
    if (!se) return;
    await requireOpen(db, se.sessionId);
    await db.sessionExercises.update(se.id, patch);
    if (se.workoutExerciseId) await db.workoutExercises.update(se.workoutExerciseId, patch);
  });
}

export async function setSessionNote(db: GymDb, sessionId: Id, note: string): Promise<void> {
  await db.transaction('rw', db.sessions, async () => {
    await requireOpen(db, sessionId);
    await db.sessions.update(sessionId, { note });
  });
}

async function newTodayOnly(
  db: GymDb,
  sessionId: Id,
  exerciseId: Id,
  order: number,
  copyTargetFrom?: SessionExercise,
): Promise<SessionExercise> {
  const exercise = await db.exercises.get(exerciseId);
  if (!exercise) throw new Error('Exercise not found.');
  const se: SessionExercise = withoutUndefined({
    id: newId(),
    sessionId,
    exerciseId,
    workoutExerciseId: null,
    exerciseName: exercise.name,
    order,
    targetSets: copyTargetFrom?.targetSets,
    repMin: copyTargetFrom?.repMin,
    repMax: copyTargetFrom?.repMax,
    targetSeconds: copyTargetFrom?.targetSeconds,
    restSec: copyTargetFrom?.restSec,
    note: '',
  });
  await db.sessionExercises.add(se);
  const previous = await previousSets(db, { workoutExerciseId: null, exerciseId }, sessionId);
  const previousCount = previous && (exercise.perSide ? Math.ceil(previous.sets.length / 2) : previous.sets.length);
  const count = se.targetSets ?? previousCount ?? DEFAULT_TODAY_ONLY_SETS;
  await db.setLogs.bulkAdd(emptySets(se, count, exercise));
  return se;
}

const sessionTables = (db: GymDb) => [db.sessions, db.sessionExercises, db.setLogs, db.exercises, db.workoutExercises];

/** Adds an exercise to this session only. The template is not touched. */
export async function addTodayOnly(db: GymDb, sessionId: Id, exerciseId: Id): Promise<void> {
  await db.transaction('rw', sessionTables(db), async () => {
    await requireOpen(db, sessionId);
    const all = await db.sessionExercises.where('sessionId').equals(sessionId).toArray();
    await newTodayOnly(db, sessionId, exerciseId, nextOrder(all));
  });
}

/**
 * Swaps an exercise for another one in this session only (machine taken).
 * Keeps the target. If sets were already ticked, the old exercise stays and the
 * new one goes right after it.
 */
export async function swapTodayOnly(db: GymDb, sessionExerciseId: Id, exerciseId: Id): Promise<void> {
  await db.transaction('rw', sessionTables(db), async () => {
    const old = await db.sessionExercises.get(sessionExerciseId);
    if (!old) return;
    await requireOpen(db, old.sessionId);
    const sets = await db.setLogs.where('sessionExerciseId').equals(old.id).toArray();
    const keepOld = sets.some((s) => s.doneAt !== undefined);

    const all = (await db.sessionExercises.where('sessionId').equals(old.sessionId).toArray()).sort(byOrder);
    if (!keepOld) {
      await db.setLogs.bulkDelete(sets.map((s) => s.id));
      await db.sessionExercises.delete(old.id);
    }
    const created = await newTodayOnly(db, old.sessionId, exerciseId, old.order, old);
    // Renumber so the new exercise sits where the old one was (or right after it).
    const rest = all.filter((se) => se.id !== old.id);
    const at = all.findIndex((se) => se.id === old.id);
    const ordered = [...rest.slice(0, at), ...(keepOld ? [old] : []), created, ...rest.slice(at)];
    for (const [order, se] of ordered.entries()) await db.sessionExercises.update(se.id, { order });
  });
}

/** Removes an exercise from this session only, if none of its sets are ticked. */
export async function removeFromSession(db: GymDb, sessionExerciseId: Id): Promise<void> {
  await db.transaction('rw', sessionTables(db), async () => {
    const se = await db.sessionExercises.get(sessionExerciseId);
    if (!se) return;
    await requireOpen(db, se.sessionId);
    const sets = await db.setLogs.where('sessionExerciseId').equals(se.id).toArray();
    if (sets.some((s) => s.doneAt !== undefined)) throw new Error('Untick its sets first.');
    await db.setLogs.bulkDelete(sets.map((s) => s.id));
    await db.sessionExercises.delete(se.id);
  });
}

/** Deletes a session that was never finished, with everything in it. */
export async function discardSession(db: GymDb, sessionId: Id): Promise<void> {
  await db.transaction('rw', [db.sessions, db.sessionExercises, db.setLogs], async () => {
    await requireOpen(db, sessionId);
    await db.setLogs.where('sessionId').equals(sessionId).delete();
    await db.sessionExercises.where('sessionId').equals(sessionId).delete();
    await db.sessions.delete(sessionId);
  });
}

/**
 * Deletes a finished session the user asked to remove (a mistake or a test),
 * with its exercises and sets. Photos added after it are kept, unlinked.
 * Library exercises only it used (today-only ones) go too. Rows the last
 * backup holds are noted, so the next backup isn't taken for lost data.
 * Once a workout has no sessions left, it can be deleted again.
 */
export async function deleteFinishedSession(db: GymDb, sessionId: Id): Promise<void> {
  await db.transaction('rw', [...DELETE_TABLES(db), db.photos, db.meta], async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) return;
    if (session.finishedAt === undefined) throw new Error('This session is still open: discard it instead.');
    const sets = await db.setLogs.where('sessionId').equals(sessionId).toArray();
    const exercises = await db.sessionExercises.where('sessionId').equals(sessionId).toArray();
    for (const photo of await db.photos.where('sessionId').equals(sessionId).toArray()) {
      const { sessionId: _unlinked, ...rest } = photo;
      await db.photos.put(rest);
    }
    await db.setLogs.bulkDelete(sets.map((s) => s.id));
    await db.sessionExercises.bulkDelete(exercises.map((e) => e.id));
    await db.sessions.delete(sessionId);
    for (const exerciseId of new Set(exercises.map((e) => e.exerciseId))) await deleteExerciseIfUnused(db, exerciseId);

    const lastBackupAt = await getMeta<EpochMs>(db, 'lastBackupAt');
    const enteredAt = session.loggedAt ?? session.finishedAt;
    if (lastBackupAt !== undefined && enteredAt < lastBackupAt) {
      await noteDeletedSinceBackup(db, 'sessions', 1);
      await noteDeletedSinceBackup(db, 'setLogs', sets.length);
    }
  });
}

/**
 * Finishes a session: keeps only ticked sets and the exercises that have some.
 * If nothing was ticked, the workout wasn't done and the session is discarded.
 * A past session logged later is saved on its own day: it finishes at its
 * startedAt, and so do its sets.
 */
export async function finishSession(
  db: GymDb,
  sessionId: Id,
  now: EpochMs = Date.now(),
): Promise<'saved' | 'discarded'> {
  return db.transaction('rw', [db.sessions, db.sessionExercises, db.setLogs], async () => {
    const session = await requireOpen(db, sessionId);
    const past = session.loggedAt !== undefined;
    const sets = await db.setLogs.where('sessionId').equals(sessionId).toArray();
    const done = sets.filter((s) => s.doneAt !== undefined);
    if (done.length === 0) {
      await discardSession(db, sessionId);
      return 'discarded';
    }
    await db.setLogs.bulkDelete(sets.filter((s) => s.doneAt === undefined).map((s) => s.id));

    const withSets = new Set(done.map((s) => s.sessionExerciseId));
    const ses = (await db.sessionExercises.where('sessionId').equals(sessionId).toArray()).sort(byOrder);
    await db.sessionExercises.bulkDelete(ses.filter((se) => !withSets.has(se.id)).map((se) => se.id));
    // Renumber sets and exercises so history has no gaps.
    for (const [order, se] of ses.filter((se) => withSets.has(se.id)).entries()) {
      await db.sessionExercises.update(se.id, { order });
      const seSets = done.filter((s) => s.sessionExerciseId === se.id).sort((a, b) => a.setIndex - b.setIndex);
      for (const [setIndex, s] of seSets.entries()) {
        await db.setLogs.update(s.id, past ? { setIndex, doneAt: session.startedAt } : { setIndex });
      }
    }
    await db.sessions.update(sessionId, { finishedAt: past ? session.startedAt : now });
    return 'saved';
  });
}

/**
 * Closes sessions left open (e.g. the app was killed, or Finish was never
 * tapped): saved with what was ticked, or discarded if nothing was.
 */
export async function closeStaleSessions(db: GymDb, now: EpochMs = Date.now()): Promise<void> {
  for (const session of await listOpenSessions(db)) {
    const sets = await db.setLogs.where('sessionId').equals(session.id).toArray();
    const lastActivity = Math.max(session.startedAt, session.loggedAt ?? 0, ...sets.map((s) => s.doneAt ?? 0));
    if (now - lastActivity < STALE_SESSION_MS) continue;
    await finishSession(db, session.id, lastActivity);
  }
}

// ---------------------------------------------------------------- Screen queries

export interface SlotView {
  slot: WorkoutExercise;
  exercise: Exercise | undefined;
  previous: PreviousSets | null;
}

export interface WorkoutView {
  workout: Workout;
  slots: SlotView[];
  /** The latest finished session of this workout. */
  last: Session | null;
}

export async function loadWorkoutView(db: GymDb, workout: Workout): Promise<WorkoutView> {
  const slots = await listSlots(db, workout.id);
  const exercises = await db.exercises.bulkGet(slots.map((s) => s.exerciseId));
  const previous = await Promise.all(
    slots.map((slot) => previousSets(db, { workoutExerciseId: slot.id, exerciseId: slot.exerciseId })),
  );
  const sessions = await db.sessions.where('workoutId').equals(workout.id).toArray();
  const finished = sessions.filter((s) => s.finishedAt !== undefined).sort((a, b) => b.startedAt - a.startedAt);
  return {
    workout,
    slots: slots.map((slot, i) => ({ slot, exercise: exercises[i], previous: previous[i] ?? null })),
    last: finished[0] ?? null,
  };
}

export interface SessionExerciseView {
  se: SessionExercise;
  exercise: Exercise | undefined;
  sets: SetLog[];
  previous: PreviousSets | null;
}

export interface SessionView {
  session: Session;
  workout: Workout | undefined;
  exercises: SessionExerciseView[];
}

export async function loadSessionView(db: GymDb, sessionId: Id): Promise<SessionView | null> {
  const session = await db.sessions.get(sessionId);
  if (!session) return null;
  const workout = await db.workouts.get(session.workoutId);
  const ses = (await db.sessionExercises.where('sessionId').equals(sessionId).toArray()).sort(byOrder);
  const sets = await db.setLogs.where('sessionId').equals(sessionId).toArray();
  const exercises = await db.exercises.bulkGet(ses.map((se) => se.exerciseId));
  const previous = await Promise.all(ses.map((se) => previousSets(db, se, sessionId, session.startedAt)));
  return {
    session,
    workout,
    exercises: ses.map((se, i) => ({
      se,
      exercise: exercises[i],
      sets: sets.filter((s) => s.sessionExerciseId === se.id).sort((a, b) => a.setIndex - b.setIndex),
      previous: previous[i] ?? null,
    })),
  };
}

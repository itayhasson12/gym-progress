// Body weight and progress photos (docs/spec.md, "Progress").

import { getLastBackupAt, noteDeletedSinceBackup } from '../backup/backup';
import type { GymDb } from '../db/db';
import { newId } from '../db/ids';
import type { BodyWeight, EpochMs, Id, IsoDate, Photo, WorkoutKind } from '../db/types';
import { addDays, isoDateOf, jerusalemTime, weekStartDate } from '../lib/week';

export const MIN_KG = 20;
export const MAX_KG = 400;

// ---------------------------------------------------------------- Body weight

/** Newest first. */
export async function listBodyWeights(db: GymDb): Promise<BodyWeight[]> {
  return (await db.bodyWeights.orderBy('date').reverse().toArray());
}

/** Sunday to Saturday of that date's week. */
export function weekOf(date: IsoDate): { start: IsoDate; end: IsoDate } {
  const start = weekStartDate(jerusalemTime(date, 12));
  return { start, end: addDays(start, 6) };
}

/** The entry that saving on `date` would replace (one per week), other than `exceptId`. */
export async function bodyWeightInWeek(db: GymDb, date: IsoDate, exceptId?: Id): Promise<BodyWeight | undefined> {
  const { start, end } = weekOf(date);
  const inWeek = await db.bodyWeights.where('date').between(start, end, true, true).toArray();
  return inWeek.filter((b) => b.id !== exceptId).sort((a, b) => b.date.localeCompare(a.date))[0];
}

export function checkBodyWeight(date: IsoDate, kg: number, now: EpochMs = Date.now()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Pick a date.';
  if (date > isoDateOf(now)) return "The date can't be in the future.";
  if (!Number.isFinite(kg) || kg < MIN_KG || kg > MAX_KG) return `Enter a weight between ${MIN_KG} and ${MAX_KG} kg.`;
  return null;
}

/**
 * Saves a body weight. One entry per week: another entry in that week is
 * replaced (the existing row is updated, or deleted when an edited entry
 * moves into its week). Returns the saved entry's id.
 */
export async function saveBodyWeight(
  db: GymDb,
  entry: { id?: Id; date: IsoDate; kg: number },
  now: EpochMs = Date.now(),
): Promise<Id> {
  const problem = checkBodyWeight(entry.date, entry.kg, now);
  if (problem) throw new Error(problem);
  const kg = Math.round(entry.kg * 100) / 100;
  return db.transaction('rw', [db.bodyWeights, db.meta], async () => {
    const { start, end } = weekOf(entry.date);
    const others = (await db.bodyWeights.where('date').between(start, end, true, true).toArray()).filter(
      (b) => b.id !== entry.id,
    );
    let keepId = entry.id;
    if (keepId === undefined && others.length > 0) keepId = others.shift()!.id; // replace in place
    if (others.length > 0) {
      await db.bodyWeights.bulkDelete(others.map((b) => b.id));
      await noteDeleted(db, 'bodyWeights', others.map((b) => b.enteredAt ?? jerusalemTime(b.date)));
    }
    const row: BodyWeight = { id: keepId ?? newId(), date: entry.date, kg, enteredAt: now };
    await db.bodyWeights.put(row);
    return row.id;
  });
}

export async function deleteBodyWeight(db: GymDb, id: Id): Promise<void> {
  await db.transaction('rw', [db.bodyWeights, db.meta], async () => {
    const row = await db.bodyWeights.get(id);
    if (!row) return;
    await db.bodyWeights.delete(id);
    await noteDeleted(db, 'bodyWeights', [row.enteredAt ?? jerusalemTime(row.date)]);
  });
}

// ---------------------------------------------------------------- Photos

/** Newest first. */
export async function listPhotos(db: GymDb): Promise<Photo[]> {
  return db.photos.orderBy('takenAt').reverse().toArray();
}

export async function listSessionPhotos(db: GymDb, sessionId: Id): Promise<Photo[]> {
  return (await db.photos.where('sessionId').equals(sessionId).toArray()).sort((a, b) => a.takenAt - b.takenAt);
}

export interface NewPhoto {
  takenAt: EpochMs;
  blob: Blob;
  thumb: Blob;
  /** The session this photo was taken after; overrides addPhotos' `sessionId`. */
  sessionId?: Id;
}

/** `sessionId` links every photo to the workout they were added after. */
export async function addPhotos(
  db: GymDb,
  photos: NewPhoto[],
  sessionId?: Id,
  now: EpochMs = Date.now(),
): Promise<Id[]> {
  const rows: Photo[] = photos.map((p) => ({
    id: newId(),
    takenAt: p.takenAt,
    ...((p.sessionId ?? sessionId) !== undefined && { sessionId: p.sessionId ?? sessionId }),
    blob: p.blob,
    thumb: p.thumb,
    enteredAt: now,
  }));
  await db.photos.bulkAdd(rows);
  return rows.map((r) => r.id);
}

/** A finished session a photo is (or can be) linked to, e.g. "After A1 · Weights". */
export interface LinkedSession {
  sessionId: Id;
  workoutName: string;
  kind: WorkoutKind;
  finishedAt: EpochMs;
}

/**
 * The finished session behind `sessionId`, through session → workout → program
 * (archived workouts and programs included). Null when there's none (a
 * standalone photo, or a session that was deleted since).
 */
export async function linkedSession(db: GymDb, sessionId: Id | undefined): Promise<LinkedSession | null> {
  if (!sessionId) return null;
  const session = await db.sessions.get(sessionId);
  if (!session || session.finishedAt === undefined) return null;
  const workout = await db.workouts.get(session.workoutId);
  const program = workout && (await db.programs.get(workout.programId));
  return {
    sessionId,
    workoutName: workout?.name ?? 'Workout',
    kind: program?.kind ?? 'weights',
    finishedAt: session.finishedAt,
  };
}

const KIND_ORDER: WorkoutKind[] = ['weights', 'abs', 'stretches'];

/**
 * Sessions finished on `date` (Asia/Jerusalem): Weights first, then Abs, then
 * Stretches (progress photos are usually taken after lifting); the latest
 * first within a kind.
 */
export async function sessionsFinishedOn(db: GymDb, date: IsoDate): Promise<LinkedSession[]> {
  // A session closes at most 12h after it starts, so it started that day or the day before.
  const from = jerusalemTime(addDays(date, -1), 0);
  const to = jerusalemTime(addDays(date, 1), 0);
  const sessions = await db.sessions.where('startedAt').between(from, to, true, false).toArray();
  const sameDay = sessions.filter((s) => s.finishedAt !== undefined && isoDateOf(s.finishedAt) === date);
  const linked = (await Promise.all(sameDay.map((s) => linkedSession(db, s.id)))).filter(
    (l): l is LinkedSession => l !== null,
  );
  return linked.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.finishedAt - a.finishedAt);
}

/** The session a standalone photo taken on `date` is offered when it's added. */
export async function sessionFinishedOn(db: GymDb, date: IsoDate): Promise<LinkedSession | null> {
  return (await sessionsFinishedOn(db, date))[0] ?? null;
}

/**
 * Links a saved standalone photo to a finished session (asked for by the user,
 * for photos added before linking was offered). Only the photo's `sessionId`
 * changes; the session and its logs are untouched.
 */
export async function linkPhoto(db: GymDb, photoId: Id, sessionId: Id): Promise<void> {
  await db.transaction('rw', [db.photos, db.sessions], async () => {
    const session = await db.sessions.get(sessionId);
    if (!session || session.finishedAt === undefined) throw new Error('That workout is no longer saved.');
    const updated = await db.photos.update(photoId, { sessionId });
    if (updated === 0) throw new Error("This photo doesn't exist anymore.");
  });
}

export async function deletePhoto(db: GymDb, id: Id): Promise<void> {
  await db.transaction('rw', [db.photos, db.meta], async () => {
    const row = await db.photos.get(id);
    if (!row) return;
    await db.photos.delete(id);
    await noteDeleted(db, 'photos', [row.enteredAt ?? row.takenAt]);
  });
}

/** Deletions of rows the last backup holds don't count as lost data there. */
export async function noteDeleted(db: GymDb, table: string, enteredAt: EpochMs[]): Promise<void> {
  const last = await getLastBackupAt(db);
  if (last === undefined) return;
  await noteDeletedSinceBackup(db, table, enteredAt.filter((at) => at < last).length);
}

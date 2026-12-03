import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { backupShrinkage, createBackup, isBackupDue, markBackedUp } from '../backup/backup';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import { jerusalemTime } from '../lib/week';
import {
  addPhotos,
  deleteBodyWeight,
  deletePhoto,
  linkedSession,
  linkPhoto,
  listBodyWeights,
  saveBodyWeight,
  sessionFinishedOn,
  sessionsFinishedOn,
  weekOf,
} from './repo';

const NOW = jerusalemTime('2026-12-01', 18); // Tuesday

const dbs: { db: GymDb; name: string }[] = [];
function freshDb(): GymDb {
  const name = `test-${newId()}`;
  const db = createDb(name);
  dbs.push({ db, name });
  return db;
}
afterEach(async () => {
  for (const { db, name } of dbs.splice(0)) {
    db.close();
    await Dexie.delete(name);
  }
});

const jpeg = (n: number) => new Blob([new Uint8Array(n)], { type: 'image/jpeg' });

describe('body weight', () => {
  it('weeks run Sunday to Saturday', () => {
    expect(weekOf('2026-12-01')).toEqual({ start: '2026-11-29', end: '2026-12-05' });
    expect(weekOf('2026-11-29')).toEqual({ start: '2026-11-29', end: '2026-12-05' });
    expect(weekOf('2026-11-28')).toEqual({ start: '2026-11-22', end: '2026-11-28' });
  });

  it('keeps one entry per week: a second one replaces the first', async () => {
    const db = freshDb();
    const first = await saveBodyWeight(db, { date: '2026-11-29', kg: 81 }, NOW);
    await saveBodyWeight(db, { date: '2026-11-25', kg: 81.6 }, NOW); // the week before
    const replaced = await saveBodyWeight(db, { date: '2026-12-01', kg: 80.4 }, NOW);
    expect(replaced).toBe(first);
    const all = await listBodyWeights(db);
    expect(all.map((b) => [b.date, b.kg])).toEqual([
      ['2026-12-01', 80.4],
      ['2026-11-25', 81.6],
    ]);
    expect(all[0]!.enteredAt).toBe(NOW);
  });

  it('moving an entry into another week replaces that week’s entry', async () => {
    const db = freshDb();
    const a = await saveBodyWeight(db, { date: '2026-11-25', kg: 82 }, NOW);
    await saveBodyWeight(db, { date: '2026-11-30', kg: 81 }, NOW);
    await saveBodyWeight(db, { id: a, date: '2026-12-01', kg: 80 }, NOW);
    const all = await listBodyWeights(db);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: a, date: '2026-12-01', kg: 80 });
  });

  it('refuses future dates and impossible weights', async () => {
    const db = freshDb();
    await expect(saveBodyWeight(db, { date: '2026-12-02', kg: 80 }, NOW)).rejects.toThrow(/future/);
    await expect(saveBodyWeight(db, { date: '2026-12-01', kg: 5 }, NOW)).rejects.toThrow(/between/);
    await expect(saveBodyWeight(db, { date: '2026-12-01', kg: Number.NaN }, NOW)).rejects.toThrow(/between/);
    expect(await db.bodyWeights.count()).toBe(0);
  });
});

describe('photos', () => {
  it('adds photos linked to a session and deletes them', async () => {
    const db = freshDb();
    const ids = await addPhotos(db, [{ takenAt: NOW - 1000, blob: jpeg(10), thumb: jpeg(2) }], 's1', NOW);
    const row = await db.photos.get(ids[0]!);
    expect(row).toMatchObject({ sessionId: 's1', takenAt: NOW - 1000, enteredAt: NOW });
    expect(row!.blob.size).toBe(10);
    await deletePhoto(db, ids[0]!);
    expect(await db.photos.count()).toBe(0);
  });

  it('a standalone photo has no sessionId field', async () => {
    const db = freshDb();
    const [id] = await addPhotos(db, [{ takenAt: NOW, blob: jpeg(1), thumb: jpeg(1) }], undefined, NOW);
    const row = await db.photos.get(id!);
    expect(row && 'sessionId' in row).toBe(false);
  });

  it('a photo can carry its own sessionId (a standalone photo linked to that day’s workout)', async () => {
    const db = freshDb();
    const [linked, alone] = await addPhotos(
      db,
      [
        { takenAt: NOW, blob: jpeg(1), thumb: jpeg(1), sessionId: 's1' },
        { takenAt: NOW, blob: jpeg(1), thumb: jpeg(1) },
      ],
      undefined,
      NOW,
    );
    expect((await db.photos.get(linked!))?.sessionId).toBe('s1');
    expect('sessionId' in (await db.photos.get(alone!))!).toBe(false);
  });
});

describe('photo ↔ session link', () => {
  async function seed(db: GymDb) {
    await db.programs.bulkAdd([
      { id: 'old', name: 'Block 1', kind: 'weights', active: false, createdAt: 0, archivedAt: 1 },
      { id: 'abs', name: 'Abs', kind: 'abs', active: true, createdAt: 0 },
    ]);
    await db.workouts.bulkAdd([
      { id: 'a1', programId: 'old', name: 'A1', order: 0, archived: true },
      { id: 'core', programId: 'abs', name: 'Core', order: 0, archived: false },
    ]);
    const at = (date: string, hour: number) => jerusalemTime(date, hour);
    await db.sessions.bulkAdd([
      // Abs after lifting the same day: the photo is offered the weights session.
      { id: 'lift', workoutId: 'a1', startedAt: at('2026-12-01', 17), finishedAt: at('2026-12-01', 18), note: '' },
      { id: 'core1', workoutId: 'core', startedAt: at('2026-12-01', 18), finishedAt: at('2026-12-01', 18.5), note: '' },
      // Started before midnight, finished after: counts on the day it finished.
      { id: 'late', workoutId: 'core', startedAt: at('2026-11-29', 23), finishedAt: at('2026-11-30', 0.5), note: '' },
      // Still open: never offered.
      { id: 'open', workoutId: 'a1', startedAt: at('2026-12-02', 9), note: '' },
    ]);
  }

  it('reads the workout name and kind, archived workouts included', async () => {
    const db = freshDb();
    await seed(db);
    expect(await linkedSession(db, 'lift')).toMatchObject({ sessionId: 'lift', workoutName: 'A1', kind: 'weights' });
    expect(await linkedSession(db, undefined)).toBeNull();
    expect(await linkedSession(db, 'deleted')).toBeNull();
  });

  it('offers a session finished the same day, weights first', async () => {
    const db = freshDb();
    await seed(db);
    expect((await sessionFinishedOn(db, '2026-12-01'))?.sessionId).toBe('lift');
    expect((await sessionFinishedOn(db, '2026-11-30'))?.sessionId).toBe('late');
    expect(await sessionFinishedOn(db, '2026-11-29')).toBeNull();
    expect(await sessionFinishedOn(db, '2026-12-02')).toBeNull();
    expect((await sessionsFinishedOn(db, '2026-12-01')).map((s) => [s.sessionId, s.kind])).toEqual([
      ['lift', 'weights'],
      ['core1', 'abs'],
    ]);
  });

  it('links a saved standalone photo to a finished session, touching nothing else', async () => {
    const db = freshDb();
    await seed(db);
    const [id] = await addPhotos(db, [{ takenAt: jerusalemTime('2026-12-01', 19), blob: jpeg(5), thumb: jpeg(1) }], undefined, NOW);
    const before = await db.photos.get(id!);
    const sessionBefore = await db.sessions.get('lift');
    await linkPhoto(db, id!, 'lift');
    expect(await db.photos.get(id!)).toEqual({ ...before, sessionId: 'lift' });
    expect(await db.sessions.get('lift')).toEqual(sessionBefore);
    expect(await linkedSession(db, (await db.photos.get(id!))!.sessionId)).toMatchObject({ workoutName: 'A1', kind: 'weights' });
    await expect(linkPhoto(db, id!, 'open')).rejects.toThrow();
    await expect(linkPhoto(db, 'missing', 'lift')).rejects.toThrow();
    expect((await db.photos.get(id!))?.sessionId).toBe('lift');
  });
});

describe('deletes and backups', () => {
  it('deleting what the last backup has is not reported as lost data', async () => {
    const db = freshDb();
    const [p1, p2] = await addPhotos(
      db,
      [
        { takenAt: NOW - 3, blob: jpeg(1), thumb: jpeg(1) },
        { takenAt: NOW - 2, blob: jpeg(1), thumb: jpeg(1) },
      ],
      undefined,
      NOW - 10,
    );
    const bw = await saveBodyWeight(db, { date: '2026-11-29', kg: 80 }, NOW - 10);
    const backup = await createBackup(db, NOW - 5);
    await markBackedUp(db, backup.exportedAt, backup.counts);

    await deletePhoto(db, p1!);
    await deleteBodyWeight(db, bw);
    expect(await backupShrinkage(db, await createBackup(db, NOW))).toEqual([]);

    // A photo lost some other way is still reported.
    await db.photos.delete(p2!);
    expect(await backupShrinkage(db, await createBackup(db, NOW))).toEqual(['1 photo']);
  });

  it('deleting something added after the last backup does not hide a real loss', async () => {
    const db = freshDb();
    const [old] = await addPhotos(db, [{ takenAt: NOW - 3, blob: jpeg(1), thumb: jpeg(1) }], undefined, NOW - 10);
    const backup = await createBackup(db, NOW - 5);
    await markBackedUp(db, backup.exportedAt, backup.counts);
    const [added] = await addPhotos(db, [{ takenAt: NOW, blob: jpeg(1), thumb: jpeg(1) }], undefined, NOW);
    await deletePhoto(db, added!);
    await db.photos.delete(old!); // lost
    expect(await backupShrinkage(db, await createBackup(db, NOW))).toEqual(['1 photo']);
  });

  it('a new backup clears the deletion record', async () => {
    const db = freshDb();
    const [p] = await addPhotos(db, [{ takenAt: NOW - 3, blob: jpeg(1), thumb: jpeg(1) }], undefined, NOW - 10);
    const first = await createBackup(db, NOW - 5);
    await markBackedUp(db, first.exportedAt, first.counts);
    await deletePhoto(db, p!);
    expect(await db.meta.get('deletedSinceBackup')).toBeDefined();
    const second = await createBackup(db, NOW);
    await markBackedUp(db, second.exportedAt, second.counts);
    expect(await db.meta.get('deletedSinceBackup')).toBeUndefined();
  });

  it('old photos and backfilled body weights count as new for the weekly reminder', async () => {
    const lastSunday = jerusalemTime('2026-11-29');
    const afterClose = jerusalemTime('2026-12-06', 9); // next Sunday morning

    const db = freshDb();
    await markBackedUp(db, lastSunday + 60_000, {}); // backed up early in the week
    expect(await isBackupDue(db, afterClose)).toBe(false);
    // Entered during the week, dated months earlier.
    await addPhotos(db, [{ takenAt: jerusalemTime('2026-06-01'), blob: jpeg(1), thumb: jpeg(1) }], undefined, NOW);
    expect(await isBackupDue(db, afterClose)).toBe(true);

    const db2 = freshDb();
    await markBackedUp(db2, lastSunday + 60_000, {});
    await saveBodyWeight(db2, { date: '2026-05-03', kg: 84 }, NOW);
    expect(await isBackupDue(db2, afterClose)).toBe(true);
  });
});

import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { backupShrinkage, createBackup, isBackupDue, markBackedUp } from '../backup/backup';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import { jerusalemTime } from '../lib/week';
import { checkRun, deleteRun, formatKm, formatPace, formatRunTime, listRuns, paceOf, parseRunTime, saveRun } from './runs';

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

describe('run time and pace', () => {
  it('parses clock times, packed digits and plain minutes', () => {
    expect(parseRunTime('')).toBeUndefined();
    expect(parseRunTime('27:45')).toBe(27 * 60 + 45);
    expect(parseRunTime('1:05:12')).toBe(3912);
    expect(parseRunTime('2745')).toBe(27 * 60 + 45);
    expect(parseRunTime('945')).toBe(9 * 60 + 45);
    expect(parseRunTime('10512')).toBe(3912);
    expect(parseRunTime('25')).toBe(25 * 60);
    expect(parseRunTime('25,5')).toBe(1530);
    expect(parseRunTime('2799')).toBeNaN();
    expect(parseRunTime('16512')).toBeNaN(); // 1:65:12
    expect(parseRunTime('abc')).toBeNaN();
  });

  it('formats time, pace and km', () => {
    expect(formatRunTime(1530)).toBe('25:30');
    expect(formatRunTime(3912)).toBe('1:05:12');
    expect(formatPace(paceOf({ distanceKm: 5, durationSec: 1530 }))).toBe('5:06');
    expect(formatKm(10.555)).toBe('10.56');
    expect(formatKm(5)).toBe('5');
  });

  it('checks distance, time and date', () => {
    const ok = { date: '2026-12-01', distanceKm: 5, durationSec: 1500 };
    expect(checkRun(ok, NOW)).toBeNull();
    expect(checkRun({ ...ok, distanceKm: 0 }, NOW)).toMatch(/distance/);
    expect(checkRun({ ...ok, durationSec: Number.NaN }, NOW)).toMatch(/time/);
    expect(checkRun({ ...ok, date: '2026-12-02' }, NOW)).toMatch(/future/);
  });
});

describe('runs repo', () => {
  it('adds, edits and lists runs newest first', async () => {
    const db = freshDb();
    const a = await saveRun(db, { date: '2026-11-25', distanceKm: 5, durationSec: 1500, note: ' easy ' }, NOW);
    const b = await saveRun(db, { date: '2026-11-30', distanceKm: 10, durationSec: 3300, note: 'ריצה ארוכה' }, NOW + 1);
    expect((await listRuns(db)).map((r) => r.id)).toEqual([b, a]);
    expect((await db.runs.get(a))!.note).toBe('easy');

    await saveRun(db, { id: a, date: '2026-11-26', distanceKm: 5.2, durationSec: 1520, note: 'easy' }, NOW + 2);
    expect(await db.runs.count()).toBe(2);
    expect(await db.runs.get(a)).toEqual({ id: a, date: '2026-11-26', distanceKm: 5.2, durationSec: 1520, note: 'easy', enteredAt: NOW + 2 });
  });

  it('refuses an invalid run', async () => {
    const db = freshDb();
    await expect(saveRun(db, { date: '2026-12-01', distanceKm: -1, durationSec: 100, note: '' }, NOW)).rejects.toThrow(/distance/);
    expect(await db.runs.count()).toBe(0);
  });

  it('deletes a run; one the last backup holds does not count as lost data', async () => {
    const db = freshDb();
    const id = await saveRun(db, { date: '2026-11-25', distanceKm: 5, durationSec: 1500, note: '' }, NOW - 86_400_000);
    await markBackedUp(db, NOW, { runs: 1 });
    await deleteRun(db, id);
    expect(await db.runs.count()).toBe(0);
    expect(await backupShrinkage(db, await createBackup(db, NOW + 1))).toEqual([]);
  });

  it('makes the weekly backup due for a run logged last week', async () => {
    const db = freshDb();
    await db.open();
    await markBackedUp(db, jerusalemTime('2026-11-25'), {});
    // Logged last Friday, for a date a month ago.
    await db.runs.add({ id: 'r', date: '2026-10-30', distanceKm: 5, durationSec: 1500, note: '', enteredAt: jerusalemTime('2026-11-27', 9) });
    expect(await isBackupDue(db, NOW)).toBe(true);
  });
});

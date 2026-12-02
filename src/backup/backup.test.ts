import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import { jerusalemTime } from '../lib/week';
import { createZip, readEntry, readZip } from '../lib/zip';
import {
  backupShrinkage,
  createBackup,
  getLastBackupAt,
  isBackupDue,
  markBackedUp,
  readBackup,
  restoreBackup,
} from './backup';

const T = jerusalemTime('2026-12-01', 18); // Tuesday evening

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

const photoBytes = new Uint8Array(5000).map((_, i) => (i * 7) % 256);
const thumbBytes = new Uint8Array([1, 2, 3]);

/** One row in every table, with Hebrew text and photo Blobs. */
async function seed(db: GymDb) {
  await db.programs.add({ id: 'p1', name: 'תוכנית', kind: 'weights', active: true, createdAt: T });
  await db.workouts.add({ id: 'w1', programId: 'p1', name: 'A1', order: 0, archived: false });
  await db.exercises.add({ id: 'e1', name: 'Pull-up', measure: 'reps', perSide: false, bodyweight: true, weightUnit: 'kg', archived: false });
  await db.workoutExercises.add({
    id: 'we1', workoutId: 'w1', exerciseId: 'e1', order: 0, targetSets: 3, repMin: 5, repMax: 8, restSec: 120, note: 'הערה', archived: false,
  });
  await db.sessions.add({ id: 's1', workoutId: 'w1', startedAt: T - 3600_000, finishedAt: T, note: 'good' });
  await db.sessionExercises.add({
    id: 'se1', sessionId: 's1', exerciseId: 'e1', workoutExerciseId: 'we1', exerciseName: 'Pull-up', order: 0, targetSets: 3, note: '',
  });
  await db.setLogs.bulkAdd([
    { id: 'l1', sessionExerciseId: 'se1', sessionId: 's1', exerciseId: 'e1', setIndex: 0, weight: null, unit: 'kg', reps: 8, side: null, doneAt: T - 100 },
    { id: 'l2', sessionExerciseId: 'se1', sessionId: 's1', exerciseId: 'e1', setIndex: 1, weight: -20, unit: 'kg', reps: 6, side: null },
  ]);
  await db.bodyWeights.add({ id: 'b1', date: '2026-11-29', kg: 80.5 });
  await db.photos.add({
    id: 'ph1', takenAt: T, sessionId: 's1',
    blob: new Blob([photoBytes], { type: 'image/jpeg' }),
    thumb: new Blob([thumbBytes], { type: 'image/jpeg' }),
  });
  await db.runs.add({ id: 'r1', date: '2026-11-30', distanceKm: 5, durationSec: 1500, note: '' });
  await db.meta.add({ key: 'sideSwitchSec', value: 7 });
}

/** Every table's rows, with Blobs turned into bytes so they can be compared. */
async function dump(db: GymDb) {
  const out: Record<string, unknown[]> = {};
  for (const table of db.tables) {
    const rows = (await table.toArray()) as Record<string, unknown>[];
    out[table.name] = await Promise.all(
      rows.map(async (row) => {
        const copy: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) {
          copy[k] = v instanceof Blob ? { type: v.type, bytes: [...new Uint8Array(await v.arrayBuffer())] } : v;
        }
        return copy;
      }),
    );
  }
  return out;
}

describe('backup', () => {
  let source: GymDb;
  beforeEach(async () => {
    source = freshDb();
    await source.open();
    await seed(source);
  });

  it('exports and restores every table without losing anything', async () => {
    const backup = await createBackup(source, T);
    expect(backup.file.name).toBe('gym-progress-backup.zip');
    expect(backup.counts).toMatchObject({ setLogs: 2, photos: 1, meta: 1 });

    const target = freshDb();
    await target.open();
    await target.programs.add({ id: 'old', name: 'will be replaced', kind: 'abs', active: true, createdAt: 0 });

    const parsed = await readBackup(target, backup.file);
    expect(parsed.exportedAt).toBe(T);
    await restoreBackup(target, parsed);

    const before = await dump(source);
    const after = await dump(target);
    // Identical except the restore also records the backup's export time.
    expect({ ...after, meta: after.meta!.filter((m) => !['lastBackupAt', 'lastBackupCounts'].includes((m as { key: string }).key)) }).toEqual(before);
    expect(await target.programs.get('old')).toBeUndefined();
    expect(await getLastBackupAt(target)).toBe(T);
  });

  it('stores photos as separate files inside the zip', async () => {
    const backup = await createBackup(source, T);
    const entries = await readZip(backup.file);
    expect([...entries.keys()].sort()).toEqual(['backup.json', 'files/photos/ph1.blob.jpg', 'files/photos/ph1.thumb.jpg']);
    expect(await readEntry(entries.get('files/photos/ph1.blob.jpg')!)).toEqual(photoBytes);
  });

  it('changes nothing when the file is not a backup', async () => {
    const zip = await createZip([{ name: 'notes.txt', data: new Blob(['hi']) }]);
    await expect(readBackup(source, zip)).rejects.toThrow(/not a Gym Progress backup/);
    await expect(readBackup(source, new Blob(['plain text']))).rejects.toThrow(/not a zip/);
    expect((await dump(source)).sessions).toHaveLength(1);
  });

  async function backupWith(edit: (manifest: Record<string, unknown>) => void, dropFile?: string) {
    const entries = await readZip((await createBackup(source, T)).file);
    const manifest = JSON.parse(new TextDecoder().decode(await readEntry(entries.get('backup.json')!)));
    edit(manifest);
    const files = [{ name: 'backup.json', data: new Blob([JSON.stringify(manifest)]) }];
    for (const [name, entry] of entries) {
      if (name !== 'backup.json' && name !== dropFile) files.push({ name, data: entry.data });
    }
    return createZip(files);
  }

  it('refuses backups from a newer app', async () => {
    const zip = await backupWith((m) => (m.schemaVersion = 99));
    await expect(readBackup(source, zip)).rejects.toThrow(/newer version/);
    const zip2 = await backupWith((m) => ((m.tables as Record<string, unknown>).newTable = []));
    await expect(readBackup(source, zip2)).rejects.toThrow(/unknown data/);
  });

  it('restores a backup from schema v1 (weightKg) the way the database upgrades', async () => {
    // Turn the backup into what the v1 app wrote: weightKg, no units.
    const zip = await backupWith((m) => {
      m.schemaVersion = 1;
      const tables = m.tables as Record<string, Record<string, unknown>[]>;
      for (const row of tables.setLogs!) {
        row.weightKg = row.weight;
        delete row.weight;
        delete row.unit;
      }
      for (const row of tables.exercises!) delete row.weightUnit;
    });
    const target = freshDb();
    await target.open();
    const parsed = await readBackup(target, zip);
    expect(parsed.counts).toMatchObject({ setLogs: 2, exercises: 1, sessions: 1, photos: 1 });
    await restoreBackup(target, parsed);

    const before = await dump(source);
    const after = await dump(target);
    expect(after.setLogs).toEqual(before.setLogs);
    expect(after.exercises).toEqual(before.exercises);
    expect(after.sessions).toEqual(before.sessions);
    expect(after.photos).toEqual(before.photos);
    expect(await target.setLogs.get('l2')).toMatchObject({ weight: -20, unit: 'kg' });
    expect(await target.setLogs.get('l2')).not.toHaveProperty('weightKg');
  });

  it('keeps lb sets as they are through a backup', async () => {
    await source.exercises.update('e1', { weightUnit: 'lb' });
    await source.setLogs.update('l1', { weight: 22.5, unit: 'lb' });
    const target = freshDb();
    await target.open();
    await restoreBackup(target, await readBackup(target, (await createBackup(source, T)).file));
    expect(await target.setLogs.get('l1')).toMatchObject({ weight: 22.5, unit: 'lb' });
    expect(await target.setLogs.get('l2')).toMatchObject({ weight: -20, unit: 'kg' });
    expect((await target.exercises.get('e1'))?.weightUnit).toBe('lb');
  });

  it('refuses damaged backups', async () => {
    await expect(readBackup(source, await backupWith(() => {}, 'files/photos/ph1.blob.jpg'))).rejects.toThrow(/missing a file/);
    await expect(
      readBackup(source, await backupWith((m) => delete (m.tables as Record<string, unknown>).setLogs)),
    ).rejects.toThrow(/missing setLogs/);
    await expect(
      readBackup(source, await backupWith((m) => ((m.tables as Record<string, { id: string }[]>).setLogs![1]!.id = 'l1'))),
    ).rejects.toThrow(/keys/);
  });

  it('warns when a backup has less history than the last saved one', async () => {
    const first = await createBackup(source, T);
    expect(await backupShrinkage(source, first)).toEqual([]); // no previous backup
    await markBackedUp(source, T, first.counts);
    expect(await backupShrinkage(source, await createBackup(source, T + 1))).toEqual([]);

    await source.photos.clear();
    await source.setLogs.delete('l2');
    expect(await backupShrinkage(source, await createBackup(source, T + 2))).toEqual(['1 set', '1 photo']);
  });

  it('leaves the database untouched if writing fails halfway', async () => {
    const target = freshDb();
    await target.open();
    await seed(target);
    const parsed = await readBackup(target, (await createBackup(source, T)).file);
    // A row Dexie can't store (no primary key) makes bulkAdd fail mid-restore.
    parsed.tables.runs = [{ note: 'no id' }];
    await expect(restoreBackup(target, parsed)).rejects.toThrow();
    expect(await dump(target)).toEqual(await dump(source));
  });
});

describe('weekly backup reminder', () => {
  let db: GymDb;
  beforeEach(async () => {
    db = freshDb();
    await db.open();
  });

  const sunday = jerusalemTime('2026-11-29');

  it('is not due with no data, or with data from this week only', async () => {
    expect(await isBackupDue(db, T)).toBe(false);
    await db.sessions.add({ id: 's', workoutId: 'w', startedAt: sunday + 3600_000, finishedAt: sunday + 7200_000, note: '' });
    expect(await isBackupDue(db, T)).toBe(false);
  });

  it('is due after Saturday midnight until a backup is saved', async () => {
    await db.sessions.add({ id: 's', workoutId: 'w', startedAt: sunday - 86_400_000, finishedAt: sunday - 80_000_000, note: '' });
    expect(await isBackupDue(db, T)).toBe(true);
    await markBackedUp(db, T, {});
    expect(await isBackupDue(db, T)).toBe(false);
    // Next week, nothing new since the backup: not due.
    expect(await isBackupDue(db, T + 7 * 86_400_000)).toBe(false);
  });

  it('counts a past session by when it was logged', async () => {
    await markBackedUp(db, sunday - 3 * 86_400_000, {}); // last Thursday
    // Logged last Friday, for a day a month ago.
    await db.sessions.add({
      id: 's', workoutId: 'w', startedAt: sunday - 30 * 86_400_000, finishedAt: sunday - 30 * 86_400_000,
      note: '', loggedAt: sunday - 2 * 86_400_000,
    });
    expect(await isBackupDue(db, T)).toBe(true);
  });
});

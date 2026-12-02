// Backup file: one zip with backup.json (every table, every row) plus one file
// per Blob field (photos and thumbnails), so it can be saved to iCloud Drive /
// Files and restored on any phone.
//
// Export reads all tables in one transaction, so the file is a consistent
// snapshot. Import checks the whole file (format, versions, every row's key,
// every photo's checksum) before touching the database, then replaces all data
// in one transaction: it either fully succeeds or changes nothing.

import type { Table } from 'dexie';
import type { GymDb } from '../db/db';
import { upgradeBackupTables } from '../db/migrations';
import { getMeta, setMeta } from '../db/meta';
import type { EpochMs } from '../db/types';
import { jerusalemTime, weekStart } from '../lib/week';
import { createZip, readEntry, readZip, type ZipInput } from '../lib/zip';

export const BACKUP_FORMAT = 'gym-progress-backup';
/** Bump when the file layout changes (not for schema changes: see schemaVersion). */
export const BACKUP_FORMAT_VERSION = 1;
const MANIFEST = 'backup.json';

type Row = Record<string, unknown>;

interface BlobRef {
  $blob: string;
  type: string;
}

interface Manifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  /** The Dexie schema version (db.verno) the rows are in. */
  schemaVersion: number;
  exportedAt: EpochMs;
  tables: Record<string, Row[]>;
}

export interface BackupFile {
  file: File;
  exportedAt: EpochMs;
  counts: Record<string, number>;
}

function primaryKeyOf(table: Table): string {
  const keyPath = table.schema.primKey.keyPath;
  if (typeof keyPath !== 'string') throw new Error(`Table ${table.name} has an unexpected key.`);
  return keyPath;
}

function isBlobRef(value: unknown): value is BlobRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as BlobRef).$blob === 'string' &&
    typeof (value as BlobRef).type === 'string'
  );
}

function extensionFor(type: string): string {
  if (type === 'image/jpeg') return '.jpg';
  if (type === 'image/png') return '.png';
  if (type === 'image/webp') return '.webp';
  return '.bin';
}

/**
 * Always the same name, so saving it in the same Files folder makes iOS ask
 * "Replace" or "Keep Both": the app itself can't see or delete saved files.
 * The date is inside the file (exportedAt) and in Files' "modified" column.
 */
export const BACKUP_FILE_NAME = 'gym-progress-backup.zip';

/** Builds the backup file from everything in the database. */
export async function createBackup(db: GymDb, now: EpochMs = Date.now()): Promise<BackupFile> {
  const snapshot = await db.transaction('r', db.tables, async () =>
    Promise.all(db.tables.map(async (table) => [table, (await table.toArray()) as Row[]] as const)),
  );

  const files: ZipInput[] = [];
  const tables: Record<string, Row[]> = {};
  const counts: Record<string, number> = {};
  for (const [table, rows] of snapshot) {
    const keyPath = primaryKeyOf(table);
    counts[table.name] = rows.length;
    tables[table.name] = rows.map((row) => {
      const out: Row = {};
      for (const [field, value] of Object.entries(row)) {
        if (value instanceof Blob) {
          const path = `files/${table.name}/${encodeURIComponent(String(row[keyPath]))}.${field}${extensionFor(value.type)}`;
          files.push({ name: path, data: value });
          out[field] = { $blob: path, type: value.type } satisfies BlobRef;
        } else {
          out[field] = value;
        }
      }
      return out;
    });
  }

  const manifest: Manifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: db.verno,
    exportedAt: now,
    tables,
  };
  const manifestBlob = new Blob([JSON.stringify(manifest)], { type: 'application/json' });
  const zip = await createZip([{ name: MANIFEST, data: manifestBlob }, ...files], new Date(now));
  const file = new File([zip], BACKUP_FILE_NAME, { type: 'application/zip', lastModified: now });
  return { file, exportedAt: now, counts };
}

/** Records that a backup made at `exportedAt`, holding `counts` rows, was saved off the app. */
export async function markBackedUp(db: GymDb, exportedAt: EpochMs, counts: Record<string, number>): Promise<void> {
  await setMeta(db, 'lastBackupAt', exportedAt);
  await setMeta(db, 'lastBackupCounts', counts);
  await db.meta.delete('deletedSinceBackup');
}

/**
 * Notes that the user deleted `n` rows of `table` that the last backup has,
 * so the next backup having fewer of them isn't taken for lost data.
 * Call inside the deleting transaction (it needs db.meta).
 */
export async function noteDeletedSinceBackup(db: GymDb, table: string, n: number): Promise<void> {
  if (n <= 0) return;
  const deleted = (await getMeta<Record<string, number>>(db, 'deletedSinceBackup')) ?? {};
  await setMeta(db, 'deletedSinceBackup', { ...deleted, [table]: (deleted[table] ?? 0) + n });
}

/** The history kept in a backup; fewer of these than last time means data went missing. */
const HISTORY_TABLES: Record<string, [string, string]> = {
  sessions: ['workout', 'workouts'],
  setLogs: ['set', 'sets'],
  bodyWeights: ['body-weight entry', 'body-weight entries'],
  photos: ['photo', 'photos'],
  runs: ['run', 'runs'],
};

/**
 * What this backup has less of than the last saved one, e.g. "3 workouts".
 * History is append-only, so a drop means something was lost on this phone,
 * and replacing the old file would lose it for good. Empty = nothing missing.
 */
export async function backupShrinkage(db: GymDb, backup: BackupFile): Promise<string[]> {
  const last = await getMeta<Record<string, number>>(db, 'lastBackupCounts');
  if (!last) return [];
  // Deleted on purpose (a photo or body weight added by mistake) isn't lost.
  const deleted = (await getMeta<Record<string, number>>(db, 'deletedSinceBackup')) ?? {};
  const missing: string[] = [];
  for (const [table, [one, many]] of Object.entries(HISTORY_TABLES)) {
    const lost = (last[table] ?? 0) - (deleted[table] ?? 0) - (backup.counts[table] ?? 0);
    if (lost > 0) missing.push(`${lost} ${lost === 1 ? one : many}`);
  }
  return missing;
}

export async function getLastBackupAt(db: GymDb): Promise<EpochMs | undefined> {
  return getMeta<EpochMs>(db, 'lastBackupAt');
}

// ---------------------------------------------------------------- Import

export interface ParsedBackup {
  exportedAt: EpochMs;
  schemaVersion: number;
  counts: Record<string, number>;
  /** Rows ready to write, with Blob fields restored. */
  tables: Record<string, Row[]>;
}

class BackupError extends Error {}

/**
 * Reads and checks a backup file without changing anything. Throws a readable
 * error if it can't be restored.
 */
export async function readBackup(db: GymDb, input: Blob): Promise<ParsedBackup> {
  const entries = await readZip(input);
  const manifestEntry = entries.get(MANIFEST);
  if (!manifestEntry) throw new BackupError('This zip is not a Gym Progress backup.');

  let manifest: Manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(await readEntry(manifestEntry))) as Manifest;
  } catch (error) {
    if (error instanceof SyntaxError) throw new BackupError('The backup file is damaged.');
    throw error;
  }
  if (manifest?.format !== BACKUP_FORMAT) throw new BackupError('This zip is not a Gym Progress backup.');
  if (typeof manifest.formatVersion !== 'number' || manifest.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupError('This backup was made by a newer version of the app. Update the app first.');
  }
  if (!Number.isInteger(manifest.schemaVersion) || manifest.schemaVersion > db.verno) {
    throw new BackupError('This backup was made by a newer version of the app. Update the app first.');
  }
  if (manifest.schemaVersion < 1) throw new BackupError('The backup file is damaged.');
  if (typeof manifest.exportedAt !== 'number' || typeof manifest.tables !== 'object' || manifest.tables === null) {
    throw new BackupError('The backup file is damaged.');
  }

  const expected = new Set(db.tables.map((t) => t.name));
  for (const name of Object.keys(manifest.tables)) {
    if (!expected.has(name)) throw new BackupError(`The backup has unknown data ("${name}"). Update the app first.`);
  }

  const tables: Record<string, Row[]> = {};
  const counts: Record<string, number> = {};
  for (const table of db.tables) {
    const rows = manifest.tables[table.name];
    if (!Array.isArray(rows)) throw new BackupError(`The backup file is damaged (missing ${table.name}).`);
    const keyPath = primaryKeyOf(table);
    const keys = new Set<string>();
    const restored: Row[] = [];
    for (const row of rows) {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) {
        throw new BackupError(`The backup file is damaged (${table.name}).`);
      }
      const key = row[keyPath];
      if (typeof key !== 'string' || key === '' || keys.has(key)) {
        throw new BackupError(`The backup file is damaged (${table.name} keys).`);
      }
      keys.add(key);
      const out: Row = {};
      for (const [field, value] of Object.entries(row)) {
        if (isBlobRef(value)) {
          const entry = entries.get(value.$blob);
          if (!entry) throw new BackupError(`The backup is missing a file (${value.$blob}).`);
          out[field] = new Blob([await readEntry(entry)], { type: value.type });
        } else {
          out[field] = value;
        }
      }
      restored.push(out);
    }
    tables[table.name] = restored;
    counts[table.name] = restored.length;
  }
  // A backup from an older schema is upgraded the same way db.ts upgrades the
  // database (db/migrations.ts). Rows are only changed, never added or dropped.
  upgradeBackupTables(tables, manifest.schemaVersion);

  return { exportedAt: manifest.exportedAt, schemaVersion: manifest.schemaVersion, counts, tables };
}

/**
 * Replaces ALL data with the backup's, in one transaction. Afterwards the
 * last backup time is the backup's own export time, since that file holds
 * exactly this data.
 */
export async function restoreBackup(db: GymDb, backup: ParsedBackup): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
      await table.bulkAdd(backup.tables[table.name] ?? []);
    }
    await markBackedUp(db, backup.exportedAt, backup.counts);
  });
}

// ---------------------------------------------------------------- Weekly reminder

/**
 * True once a week has closed (Saturday 23:59, Jerusalem) with data from
 * before that point that no backup has covered yet.
 */
export async function isBackupDue(db: GymDb, now: EpochMs = Date.now()): Promise<boolean> {
  const closedAt = weekStart(now);
  const last = (await getLastBackupAt(db)) ?? 0;
  if (last >= closedAt) return false;
  // Rows count from when they were entered: a past session logged later, an
  // old photo, a backfilled body weight or run is new data too.
  const inRange = (at: EpochMs) => at >= last && at < closedAt;
  const [sessions, photos, bodyWeights, runs] = await Promise.all([
    db.sessions.filter((s) => inRange(s.loggedAt ?? s.startedAt)).count(),
    db.photos.filter((p) => inRange(p.enteredAt ?? p.takenAt)).count(),
    db.bodyWeights.filter((b) => inRange(b.enteredAt ?? jerusalemTime(b.date))).count(),
    db.runs.filter((r) => inRange(r.enteredAt ?? jerusalemTime(r.date))).count(),
  ]);
  return sessions + photos + bodyWeights + runs > 0;
}

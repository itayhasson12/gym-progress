import type { GymDb } from './db';

/** Keys in the `meta` table. A missing key means "use the default". */
export type MetaKey =
  | 'lastBackupAt'
  | 'lastBackupCounts'
  /** Rows the user deleted since the last backup that were in it, per table. */
  | 'deletedSinceBackup';

export async function getMeta<T>(db: GymDb, key: MetaKey): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(db: GymDb, key: MetaKey, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

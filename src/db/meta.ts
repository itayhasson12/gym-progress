import type { GymDb } from './db';

/** Keys in the `meta` table. A missing key means "use the default". */
export type MetaKey =
  | 'lastBackupAt'
  | 'lastBackupCounts'
  /** Rows the user deleted since the last backup that were in it, per table. */
  | 'deletedSinceBackup'
  /** Stretches guided mode: pause between holds, in seconds (default 5). */
  | 'sideSwitchSec'
  /** The Core abs workout was added once (workouts/abs.ts); never again. */
  | 'coreSeeded';

export async function getMeta<T>(db: GymDb, key: MetaKey): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(db: GymDb, key: MetaKey, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export const DEFAULT_SIDE_SWITCH_SEC = 5;

export async function getSideSwitchSec(db: GymDb): Promise<number> {
  const value = await getMeta<number>(db, 'sideSwitchSec');
  return typeof value === 'number' && value >= 0 ? value : DEFAULT_SIDE_SWITCH_SEC;
}

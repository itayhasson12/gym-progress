// Row upgrades between schema versions, shared by the Dexie upgrade (db.ts)
// and backup import (backup.ts), so an old database and an old backup end up
// exactly the same. Each function changes a row in place and never drops data.

type Row = Record<string, unknown>;

/** v1 → v2 (weight units): setLogs.weightKg → weight + unit 'kg'. */
export function upgradeSetLogV2(row: Row): void {
  if (!('weight' in row)) row.weight = row.weightKg ?? null;
  if (row.unit === undefined) row.unit = 'kg';
  delete row.weightKg;
}

/** v1 → v2 (weight units): every exercise is in kg until the user switches it. */
export function upgradeExerciseV2(row: Row): void {
  if (row.weightUnit === undefined) row.weightUnit = 'kg';
}

/**
 * Upgrades a backup's rows, table by table, from `fromVersion` to the latest
 * schema, the same way the database upgrades itself.
 */
export function upgradeBackupTables(tables: Record<string, Row[]>, fromVersion: number): void {
  if (fromVersion < 2) {
    for (const row of tables.setLogs ?? []) upgradeSetLogV2(row);
    for (const row of tables.exercises ?? []) upgradeExerciseV2(row);
  }
}

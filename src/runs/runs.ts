// Runs (docs/spec.md, "Runs"): entered by hand after the run, pace derived.
// Unlike workout history, a run can be edited or deleted (the user's choice).

import type { GymDb } from '../db/db';
import { newId } from '../db/ids';
import type { EpochMs, Id, IsoDate, Run } from '../db/types';
import { noteDeleted } from '../progress/repo';
import { isoDateOf, jerusalemTime } from '../lib/week';

export const MAX_KM = 300;
export const MAX_SEC = 48 * 3600;

// ---------------------------------------------------------------- Time and pace

/**
 * A run's time: "h:mm:ss", "mm:ss", plain minutes ("25", "25.5"), or digits
 * packed like a clock (3+ digits: "2745" = 27:45, "10512" = 1:05:12), since
 * the iPhone number pad has no colon. undefined = empty, NaN = invalid.
 */
export function parseRunTime(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '') return undefined;
  const hms = /^(\d+):([0-5]?\d):([0-5]?\d)$/.exec(t);
  if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  const ms = /^(\d+):([0-5]?\d)$/.exec(t);
  if (ms) return Number(ms[1]) * 60 + Number(ms[2]);
  if (/^\d{3,6}$/.test(t)) {
    // 3–4 digits: m(m)ss; 5–6 digits: h(h)mmss.
    const ss = Number(t.slice(-2));
    const mm = Number(t.length <= 4 ? t.slice(0, -2) : t.slice(-4, -2));
    const hh = t.length <= 4 ? 0 : Number(t.slice(0, -4));
    if (ss > 59 || (hh > 0 && mm > 59)) return Number.NaN;
    return hh * 3600 + mm * 60 + ss;
  }
  const minutes = /^\d{1,2}(?:\.\d+)?$/.exec(t);
  if (minutes) return Math.round(Number(t) * 60);
  return Number.NaN;
}

/** 1530 → "25:30", 3912 → "1:05:12" */
export function formatRunTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Seconds per km. */
export function paceOf(run: { distanceKm: number; durationSec: number }): number {
  return run.distanceKm > 0 ? run.durationSec / run.distanceKm : 0;
}

/** 306 → "5:06" (per km). */
export function formatPace(secPerKm: number): string {
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 5 → "5", 10.55 → "10.55" (km, up to two decimals). */
export function formatKm(km: number): string {
  return String(Math.round(km * 100) / 100);
}

// ---------------------------------------------------------------- Repo

/** Newest first; same day: last entered first. */
export async function listRuns(db: GymDb): Promise<Run[]> {
  return sortRuns(await db.runs.toArray());
}

export function sortRuns(runs: Run[]): Run[] {
  return [...runs].sort((a, b) => b.date.localeCompare(a.date) || (b.enteredAt ?? 0) - (a.enteredAt ?? 0));
}

export function checkRun(entry: { date: IsoDate; distanceKm: number; durationSec: number }, now: EpochMs = Date.now()): string | null {
  if (!Number.isFinite(entry.distanceKm) || entry.distanceKm <= 0 || entry.distanceKm > MAX_KM) {
    return `Enter a distance between 0 and ${MAX_KM} km.`;
  }
  if (!Number.isFinite(entry.durationSec) || entry.durationSec <= 0 || entry.durationSec > MAX_SEC) {
    return 'Enter a time, e.g. 25:30 or 1:05:00.';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) return 'Pick a date.';
  if (entry.date > isoDateOf(now)) return "The date can't be in the future.";
  return null;
}

/** Adds a run, or updates one when `id` is given. Returns its id. */
export async function saveRun(
  db: GymDb,
  entry: { id?: Id; date: IsoDate; distanceKm: number; durationSec: number; note: string },
  now: EpochMs = Date.now(),
): Promise<Id> {
  const problem = checkRun(entry, now);
  if (problem) throw new Error(problem);
  const row: Run = {
    id: entry.id ?? newId(),
    date: entry.date,
    distanceKm: Math.round(entry.distanceKm * 1000) / 1000,
    durationSec: Math.round(entry.durationSec),
    note: entry.note.trim(),
    enteredAt: now,
  };
  await db.runs.put(row);
  return row.id;
}

export async function deleteRun(db: GymDb, id: Id): Promise<void> {
  await db.transaction('rw', [db.runs, db.meta], async () => {
    const row = await db.runs.get(id);
    if (!row) return;
    await db.runs.delete(id);
    await noteDeleted(db, 'runs', [row.enteredAt ?? jerusalemTime(row.date)]);
  });
}

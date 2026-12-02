// Stats (docs/spec.md, "Stats"): consistency, weekly volume, per-exercise trends
// and PRs, body weight. Computed from the logs every time, never stored.

import type { GymDb } from '../db/db';
import type { EpochMs, Exercise, Id, IsoDate, Measure, SetLog, WeightUnit, WorkoutKind } from '../db/types';
import { inUnit, weightIn } from '../lib/units';
import { addDays, isoDateOf, jerusalemTime, weekStartDate } from '../lib/week';
import { readHistory, type WeeksInput } from './weeks';

export type StatsInput = Omit<WeeksInput, 'photos'>;

export const KINDS: readonly WorkoutKind[] = ['weights', 'abs', 'stretches'];

// ---------------------------------------------------------------- Ranges

export type Range = '3m' | '6m' | '1y' | 'all';
export const RANGES: readonly { range: Range; label: string }[] = [
  { range: '3m', label: '3M' },
  { range: '6m', label: '6M' },
  { range: '1y', label: '1Y' },
  { range: 'all', label: 'All' },
];
const RANGE_DAYS: Record<Exclude<Range, 'all'>, number> = { '3m': 91, '6m': 182, '1y': 365 };

/** The first day (Jerusalem) that a range covers, or null for all time. */
export function rangeStartDate(range: Range, now: EpochMs): IsoDate | null {
  if (range === 'all') return null;
  return addDays(isoDateOf(now), -RANGE_DAYS[range]);
}

/** The first moment a range covers (-Infinity for all time). */
export function rangeStart(range: Range, now: EpochMs): EpochMs {
  const date = rangeStartDate(range, now);
  return date === null ? -Infinity : jerusalemTime(date);
}

// ---------------------------------------------------------------- Weeks

export interface StatsWeek {
  /** Sunday. */
  start: IsoDate;
  sessions: Record<WorkoutKind, number>;
  /** Sets done per kind; a per-side set (L + R) counts once. */
  sets: Record<WorkoutKind, number>;
  /**
   * Weights only: kg × reps over sets with a positive load (bodyweight exercises
   * left out). Sums across exercises, so sets logged in lb are converted to kg.
   */
  tonnageKg: number;
  /** Stretches only: seconds held, both sides. */
  stretchSec: number;
  runs: number;
  runKm: number;
}

export interface Consistency {
  /** Weeks in a row with at least one session or run, up to this week (an empty current week doesn't break it yet). */
  streak: number;
  bestStreak: number;
  thisWeek: number;
  /** Sessions and runs per week over the shown weeks. */
  average: number;
}

const zeroKinds = (): Record<WorkoutKind, number> => ({ weights: 0, abs: 0, stretches: 0 });

/**
 * Every week from the first finished session or run to the current week, oldest
 * first, empty weeks included (so gaps show).
 */
export function buildStatsWeeks(input: StatsInput): StatsWeek[] {
  if (input.sessions.length === 0 && input.runs.length === 0) return [];
  const exercises = new Map(input.exercises.map((e) => [e.id, e]));
  const sessions = new Map(input.sessions.map((s) => [s.id, s]));
  const kindOf = (sessionId: Id): WorkoutKind => input.sessionInfo.get(sessionId)?.kind ?? 'weights';

  const first = weekStartDate(
    Math.min(...input.sessions.map((s) => s.startedAt), ...input.runs.map((r) => jerusalemTime(r.date, 12))),
  );
  const current = weekStartDate(input.now);
  const byStart = new Map<IsoDate, StatsWeek>();
  const weeks: StatsWeek[] = [];
  for (let start = first; start <= current; start = addDays(start, 7)) {
    const week: StatsWeek = { start, sessions: zeroKinds(), sets: zeroKinds(), tonnageKg: 0, stretchSec: 0, runs: 0, runKm: 0 };
    byStart.set(start, week);
    weeks.push(week);
  }

  for (const s of input.sessions) {
    const week = byStart.get(weekStartDate(s.startedAt));
    if (week) week.sessions[kindOf(s.id)] += 1;
  }
  for (const set of input.setLogs) {
    const session = sessions.get(set.sessionId);
    const week = session && byStart.get(weekStartDate(session.startedAt));
    if (!week) continue;
    const kind = kindOf(set.sessionId);
    if (set.side !== 'R') week.sets[kind] += 1;
    const exercise = exercises.get(set.exerciseId);
    const measure = exercise?.measure ?? 'reps';
    const kg = weightIn(set, 'kg') ?? 0;
    if (kind === 'weights' && measure === 'reps' && !exercise?.bodyweight && kg > 0 && set.reps) {
      week.tonnageKg += kg * set.reps;
    }
    if (kind === 'stretches' && measure === 'seconds' && set.seconds) week.stretchSec += set.seconds;
  }
  for (const r of input.runs) {
    const week = byStart.get(weekStartDate(jerusalemTime(r.date, 12)));
    if (!week) continue;
    week.runs += 1;
    week.runKm = Math.round((week.runKm + r.distanceKm) * 1000) / 1000;
  }
  return weeks;
}

/** Sessions of every kind plus runs. */
const total = (w: StatsWeek) => w.sessions.weights + w.sessions.abs + w.sessions.stretches + w.runs;

/** Streaks over all weeks; this week and the average over the weeks given as `shown`. */
export function consistencyOf(weeks: StatsWeek[], shown: StatsWeek[] = weeks): Consistency {
  let bestStreak = 0;
  let run = 0;
  for (const w of weeks) {
    run = total(w) > 0 ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
  }
  let streak = 0;
  for (let i = weeks.length - 1; i >= 0; i--) {
    if (total(weeks[i]!) > 0) streak++;
    else if (i < weeks.length - 1) break; // an empty current week doesn't end the streak yet
  }
  const thisWeek = weeks.length > 0 ? total(weeks[weeks.length - 1]!) : 0;
  const sum = shown.reduce((n, w) => n + total(w), 0);
  return { streak, bestStreak, thisWeek, average: shown.length > 0 ? sum / shown.length : 0 };
}

// ---------------------------------------------------------------- Exercises

/** What a per-exercise chart plots. */
export type ExerciseMetric = 'weight' | 'reps' | 'seconds' | 'cm';

export interface ExerciseOption {
  id: Id;
  name: string;
  kind: WorkoutKind;
  measure: Measure;
  bodyweight: boolean;
  /** The exercise's current unit: its weights, e1RM and records are shown in it. */
  unit: WeightUnit;
  metric: ExerciseMetric;
  /** Est. 1RM can be shown (a weighted lift, not bodyweight). */
  hasE1rm: boolean;
  sessions: number;
  lastAt: EpochMs;
}

export interface ExercisePoint {
  sessionId: Id;
  at: EpochMs;
  /** The metric's value: top set kg (or added load), best reps, longest hold, best cm. */
  value: number;
  /** Reps of the top set (weight metric). */
  topReps?: number;
  e1rm?: number;
  sets: SetLog[];
}

export interface PersonalRecord {
  label: string;
  value: number;
  /** How to show it: weight (in the exercise's unit, maybe × reps), reps, seconds, cm. */
  unit: 'weight' | 'reps' | 'seconds' | 'cm';
  reps?: number;
  at: EpochMs;
  sessionId: Id;
}

/** Epley: kg × (1 + reps / 30); a single is the weight itself. */
export function estimatedOneRepMax(kg: number, reps: number): number {
  if (reps <= 0 || kg <= 0) return 0;
  return reps === 1 ? kg : kg * (1 + reps / 30);
}

interface ExerciseHistory {
  exercise: Exercise | undefined;
  name: string;
  kind: WorkoutKind;
  /** Sets per session, sessions oldest first. */
  bySession: { sessionId: Id; at: EpochMs; sets: SetLog[] }[];
}

function histories(input: StatsInput): Map<Id, ExerciseHistory> {
  const exercises = new Map(input.exercises.map((e) => [e.id, e]));
  const sessions = new Map(input.sessions.map((s) => [s.id, s]));
  const nameOf = new Map<Id, { name: string; at: EpochMs }>();
  for (const se of input.sessionExercises) {
    const at = sessions.get(se.sessionId)?.startedAt ?? 0;
    const known = nameOf.get(se.exerciseId);
    if (!known || at > known.at) nameOf.set(se.exerciseId, { name: se.exerciseName, at });
  }

  const result = new Map<Id, ExerciseHistory>();
  const bySessionKey = new Map<string, { sessionId: Id; at: EpochMs; sets: SetLog[] }>();
  for (const set of input.setLogs) {
    const session = sessions.get(set.sessionId);
    if (!session) continue;
    let history = result.get(set.exerciseId);
    if (!history) {
      const exercise = exercises.get(set.exerciseId);
      history = {
        exercise,
        name: exercise?.name ?? nameOf.get(set.exerciseId)?.name ?? 'Exercise',
        kind: input.sessionInfo.get(set.sessionId)?.kind ?? 'weights',
        bySession: [],
      };
      result.set(set.exerciseId, history);
    }
    const key = `${set.exerciseId}/${set.sessionId}`;
    let entry = bySessionKey.get(key);
    if (!entry) {
      entry = { sessionId: set.sessionId, at: session.startedAt, sets: [] };
      bySessionKey.set(key, entry);
      history.bySession.push(entry);
    }
    // In the exercise's current unit, for computing only (never saved).
    entry.sets.push(inUnit(set, history.exercise?.weightUnit ?? 'kg'));
  }
  for (const history of result.values()) {
    history.bySession.sort((a, b) => a.at - b.at);
    for (const entry of history.bySession) {
      entry.sets.sort((a, b) => (a.side ?? '').localeCompare(b.side ?? '') || a.setIndex - b.setIndex);
    }
    // The kind it was last done in.
    const last = history.bySession[history.bySession.length - 1];
    if (last) history.kind = input.sessionInfo.get(last.sessionId)?.kind ?? history.kind;
  }
  return result;
}

function metricOf(history: ExerciseHistory): ExerciseMetric {
  const measure = history.exercise?.measure ?? 'reps';
  if (measure !== 'reps') return measure;
  if (!history.exercise?.bodyweight) return 'weight';
  // A bodyweight lift plots its added load once some set had one, else reps.
  const loaded = history.bySession.some((e) => e.sets.some((s) => s.weight !== null && s.weight !== 0));
  return loaded ? 'weight' : 'reps';
}

/** Every exercise with history, most recently done first. */
export function exerciseOptions(input: StatsInput): ExerciseOption[] {
  return [...histories(input)]
    .map(([id, h]): ExerciseOption => {
      const metric = metricOf(h);
      return {
        id,
        name: h.name,
        kind: h.kind,
        measure: h.exercise?.measure ?? 'reps',
        bodyweight: h.exercise?.bodyweight ?? false,
        unit: h.exercise?.weightUnit ?? 'kg',
        metric,
        hasE1rm: metric === 'weight' && !h.exercise?.bodyweight,
        sessions: h.bySession.length,
        lastAt: h.bySession[h.bySession.length - 1]?.at ?? 0,
      };
    })
    .sort((a, b) => b.lastAt - a.lastAt);
}

/** Heaviest set; ties go to more reps. */
function topSet(sets: SetLog[]): SetLog {
  return sets.reduce((best, s) =>
    (s.weight ?? 0) > (best.weight ?? 0) || ((s.weight ?? 0) === (best.weight ?? 0) && (s.reps ?? 0) > (best.reps ?? 0))
      ? s
      : best,
  );
}

const maxOf = (values: (number | undefined)[]): number | undefined => {
  const defined = values.filter((v): v is number => v !== undefined);
  return defined.length > 0 ? Math.max(...defined) : undefined;
};

/** One point per session the exercise was done in, oldest first. */
export function exercisePoints(input: StatsInput, exerciseId: Id): ExercisePoint[] {
  const history = histories(input).get(exerciseId);
  if (!history) return [];
  const metric = metricOf(history);
  const withE1rm = metric === 'weight' && !history.exercise?.bodyweight;
  const points: ExercisePoint[] = [];
  for (const { sessionId, at, sets } of history.bySession) {
    if (metric === 'weight') {
      const top = topSet(sets);
      const e1rm = withE1rm ? maxOf(sets.map((s) => estimatedOneRepMax(s.weight ?? 0, s.reps ?? 0))) : undefined;
      points.push({ sessionId, at, sets, value: top.weight ?? 0, topReps: top.reps, ...(e1rm ? { e1rm } : {}) });
    } else {
      const value = maxOf(sets.map((s) => s[metric]));
      if (value !== undefined) points.push({ sessionId, at, sets, value });
    }
  }
  return points;
}

/** The exercise's bests over its whole history. */
export function personalRecords(input: StatsInput, exerciseId: Id): PersonalRecord[] {
  const points = exercisePoints(input, exerciseId);
  if (points.length === 0) return [];
  const option = exerciseOptions(input).find((o) => o.id === exerciseId)!;
  const records: PersonalRecord[] = [];
  // Earliest point wins a tie: that's when the record was set.
  const best = <T,>(items: T[], score: (t: T) => number | undefined): { item: T; score: number } | undefined => {
    let result: { item: T; score: number } | undefined;
    for (const item of items) {
      const s = score(item);
      if (s !== undefined && s > 0 && (!result || s > result.score)) result = { item, score: s };
    }
    return result;
  };
  const allSets = points.flatMap((p) => p.sets.map((set) => ({ set, p })));
  const sumOf = (sets: SetLog[], field: 'reps' | 'seconds') => sets.reduce((n, s) => n + (s[field] ?? 0), 0);

  switch (option.metric) {
    case 'weight': {
      const heaviest = best(points, (p) => p.value);
      if (heaviest) {
        const { item: p } = heaviest;
        records.push({ label: option.bodyweight ? 'Most added load' : 'Heaviest set', value: p.value, unit: 'weight', reps: p.topReps, at: p.at, sessionId: p.sessionId });
      }
      const e1rm = best(points, (p) => p.e1rm);
      if (e1rm) records.push({ label: 'Best est. 1RM', value: e1rm.score, unit: 'weight', at: e1rm.item.at, sessionId: e1rm.item.sessionId });
      if (option.hasE1rm) {
        const volume = best(points, (p) => p.sets.reduce((n, s) => n + Math.max(0, s.weight ?? 0) * (s.reps ?? 0), 0));
        if (volume) records.push({ label: `Most volume (${option.unit} × reps)`, value: volume.score, unit: 'weight', at: volume.item.at, sessionId: volume.item.sessionId });
      }
      const reps = best(allSets, ({ set }) => set.reps);
      if (reps) records.push({ label: 'Most reps in a set', value: reps.score, unit: 'reps', at: reps.item.p.at, sessionId: reps.item.p.sessionId });
      break;
    }
    case 'reps':
    case 'seconds': {
      const field = option.metric;
      const unit = field === 'reps' ? 'reps' : 'seconds';
      const single = best(points, (p) => p.value);
      if (single) records.push({ label: field === 'reps' ? 'Most reps in a set' : 'Longest hold', value: single.score, unit, at: single.item.at, sessionId: single.item.sessionId });
      const session = best(points, (p) => sumOf(p.sets, field));
      if (session) records.push({ label: field === 'reps' ? 'Most reps in a session' : 'Most time in a session', value: session.score, unit, at: session.item.at, sessionId: session.item.sessionId });
      break;
    }
    case 'cm': {
      // cm can be zero or negative, so no "> 0" filter here.
      const top = points.reduce((a, p) => (p.value > a.value ? p : a));
      records.push({ label: 'Best', value: top.value, unit: 'cm', at: top.at, sessionId: top.sessionId });
      break;
    }
  }
  return records;
}

// ---------------------------------------------------------------- Runs

export interface RunPoint {
  id: Id;
  date: IsoDate;
  /** Noon that day, for a time axis. */
  at: EpochMs;
  distanceKm: number;
  durationSec: number;
  /** Seconds per km. */
  pace: number;
}

/** One point per run, oldest first. */
export function runPoints(input: Pick<StatsInput, 'runs'>): RunPoint[] {
  return [...input.runs]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.enteredAt ?? 0) - (b.enteredAt ?? 0))
    .map((r) => ({
      id: r.id,
      date: r.date,
      at: jerusalemTime(r.date, 12),
      distanceKm: r.distanceKm,
      durationSec: r.durationSec,
      pace: r.durationSec / r.distanceKm,
    }));
}

// ---------------------------------------------------------------- Loading

export interface StatsData {
  input: StatsInput;
  weeks: StatsWeek[];
  options: ExerciseOption[];
  bodyWeights: { date: IsoDate; kg: number }[];
  runs: RunPoint[];
}

/** Reads the history and builds what the Stats view needs. */
export async function loadStats(db: GymDb, now: EpochMs = Date.now()): Promise<StatsData> {
  const input = await readHistory(db, now);
  return {
    input,
    weeks: buildStatsWeeks(input),
    options: exerciseOptions(input),
    runs: runPoints(input),
    bodyWeights: [...input.bodyWeights].sort((a, b) => a.date.localeCompare(b.date)).map(({ date, kg }) => ({ date, kg })),
  };
}

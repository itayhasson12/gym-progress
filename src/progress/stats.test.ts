import { afterEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import type { Exercise, Session, SessionExercise, SetLog, Side, WorkoutKind } from '../db/types';
import { jerusalemTime } from '../lib/week';
import {
  buildStatsWeeks,
  consistencyOf,
  estimatedOneRepMax,
  exerciseOptions,
  exercisePoints,
  loadStats,
  personalRecords,
  rangeStartDate,
  runPoints,
  type StatsInput,
} from './stats';

const NOW = jerusalemTime('2026-12-01', 18); // Tuesday; week of Sun 29 Nov

const bench: Exercise = { id: 'bench', name: 'Bench press', measure: 'reps', perSide: false, weightUnit: 'kg', archived: false };
const pullUp: Exercise = { id: 'pull', name: 'Pull-up', measure: 'reps', perSide: false, bodyweight: true, weightUnit: 'kg', archived: false };
const crunch: Exercise = { id: 'crunch', name: 'Crunch', measure: 'reps', perSide: false, bodyweight: true, weightUnit: 'kg', archived: false };
const plank: Exercise = { id: 'plank', name: 'Plank', measure: 'seconds', perSide: false, bodyweight: true, weightUnit: 'kg', archived: false };
const hamstring: Exercise = { id: 'ham', name: 'Hamstring', measure: 'seconds', perSide: true, weightUnit: 'kg', archived: false };
const toeTouch: Exercise = { id: 'toe', name: 'Toe touch', measure: 'cm', perSide: false, weightUnit: 'kg', archived: false };

type SetSpec = [number | null, number] | [number | null, number, Side];

function input(sessions: { date: string; kind?: WorkoutKind; ex: { e: Exercise; sets: SetSpec[] }[] }[]): StatsInput {
  const out: StatsInput = {
    sessions: [],
    sessionInfo: new Map(),
    sessionExercises: [],
    setLogs: [],
    exercises: [bench, pullUp, crunch, plank, hamstring, toeTouch],
    bodyWeights: [],
    runs: [],
    now: NOW,
  };
  for (const s of sessions) {
    const session: Session = { id: newId(), workoutId: 'w', startedAt: jerusalemTime(s.date, 18), finishedAt: jerusalemTime(s.date, 19), note: '' };
    out.sessions.push(session);
    out.sessionInfo.set(session.id, { kind: s.kind ?? 'weights', workoutName: 'A1' });
    s.ex.forEach(({ e, sets }, order) => {
      const se: SessionExercise = { id: newId(), sessionId: session.id, exerciseId: e.id, workoutExerciseId: null, exerciseName: e.name, order, note: '' };
      out.sessionExercises.push(se);
      sets.forEach(([weight, amount, side], setIndex) => {
        out.setLogs.push({
          id: newId(),
          sessionExerciseId: se.id,
          sessionId: session.id,
          exerciseId: e.id,
          setIndex,
          weight,
          unit: 'kg',
          side: side ?? null,
          [e.measure]: amount,
        } as SetLog);
      });
    });
  }
  return out;
}

describe('estimatedOneRepMax', () => {
  it('uses Epley, and a single is the weight itself', () => {
    expect(estimatedOneRepMax(100, 1)).toBe(100);
    expect(estimatedOneRepMax(100, 5)).toBeCloseTo(116.67, 2);
    expect(estimatedOneRepMax(0, 5)).toBe(0);
    expect(estimatedOneRepMax(100, 0)).toBe(0);
  });
});

describe('rangeStartDate', () => {
  it('counts back from today, or null for all time', () => {
    expect(rangeStartDate('3m', NOW)).toBe('2026-09-01');
    expect(rangeStartDate('1y', NOW)).toBe('2025-12-01');
    expect(rangeStartDate('all', NOW)).toBeNull();
  });
});

describe('buildStatsWeeks', () => {
  it('is empty without sessions', () => {
    expect(buildStatsWeeks(input([]))).toEqual([]);
  });

  it('covers every week from the first session to now, empty ones included', () => {
    const weeks = buildStatsWeeks(
      input([
        { date: '2026-11-10', ex: [{ e: bench, sets: [[60, 8], [60, 6]] }] },
        { date: '2026-11-11', kind: 'abs', ex: [{ e: crunch, sets: [[null, 20]] }] },
        { date: '2026-11-30', kind: 'stretches', ex: [{ e: hamstring, sets: [[null, 50, 'L'], [null, 45, 'R']] }] },
      ]),
    );
    expect(weeks.map((w) => w.start)).toEqual(['2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29']);
    expect(weeks[0]!.sessions).toEqual({ weights: 1, abs: 1, stretches: 0 });
    expect(weeks[0]!.sets).toEqual({ weights: 2, abs: 1, stretches: 0 });
    expect(weeks[0]!.tonnageKg).toBe(60 * 8 + 60 * 6);
    expect(weeks[1]!.sessions).toEqual({ weights: 0, abs: 0, stretches: 0 });
    // A per-side set (L + R) is one set; both sides' seconds count.
    expect(weeks[3]!.sets.stretches).toBe(1);
    expect(weeks[3]!.stretchSec).toBe(95);
  });

  it('leaves bodyweight lifts out of tonnage', () => {
    const [week] = buildStatsWeeks(input([{ date: '2026-11-30', ex: [{ e: pullUp, sets: [[10, 5]] }, { e: bench, sets: [[50, 10]] }] }]));
    expect(week!.tonnageKg).toBe(500);
  });
});

describe('consistencyOf', () => {
  const weeksOf = (dates: string[]) => buildStatsWeeks(input(dates.map((date) => ({ date, ex: [{ e: bench, sets: [[60, 8]] }] }))));

  it('counts weeks in a row, not broken by an empty current week', () => {
    const c = consistencyOf(weeksOf(['2026-11-01', '2026-11-10', '2026-11-17', '2026-11-18', '2026-11-25']));
    expect(c.streak).toBe(4);
    expect(c.bestStreak).toBe(4);
    expect(c.thisWeek).toBe(0);
  });

  it('breaks the streak on an empty past week', () => {
    const c = consistencyOf(weeksOf(['2026-11-01', '2026-11-10', '2026-11-24', '2026-11-30']));
    expect(c.streak).toBe(2);
    expect(c.bestStreak).toBe(2);
    expect(c.thisWeek).toBe(1);
    expect(c.average).toBeCloseTo(4 / 5);
  });
});

describe('runs in stats', () => {
  const run = (id: string, date: string, distanceKm: number, durationSec: number) => ({ id, date, distanceKm, durationSec, note: '' });

  it('counts runs per week and toward consistency, even with no sessions', () => {
    const weeks = buildStatsWeeks({ ...input([]), runs: [run('a', '2026-11-17', 5, 1500), run('b', '2026-11-24', 8, 2600), run('c', '2026-11-25', 4, 1300)] });
    expect(weeks.map((w) => [w.start, w.runs, w.runKm])).toEqual([
      ['2026-11-15', 1, 5],
      ['2026-11-22', 2, 12],
      ['2026-11-29', 0, 0],
    ]);
    const c = consistencyOf(weeks);
    expect(c.streak).toBe(2);
    expect(c.average).toBeCloseTo(3 / 3);
  });

  it('a week with only a run keeps the streak going', () => {
    const base = input([
      { date: '2026-11-10', ex: [{ e: bench, sets: [[60, 8]] }] },
      { date: '2026-11-24', ex: [{ e: bench, sets: [[60, 8]] }] },
    ]);
    expect(consistencyOf(buildStatsWeeks(base)).streak).toBe(1);
    expect(consistencyOf(buildStatsWeeks({ ...base, runs: [run('a', '2026-11-18', 5, 1500)] })).streak).toBe(3);
  });

  it('plots pace per run, oldest first', () => {
    const points = runPoints({ runs: [run('b', '2026-11-30', 10, 3300), run('a', '2026-11-20', 5, 1530)] });
    expect(points.map((p) => [p.id, p.pace])).toEqual([
      ['a', 306],
      ['b', 330],
    ]);
  });
});

describe('exercise stats', () => {
  const data = input([
    { date: '2026-11-01', ex: [{ e: bench, sets: [[60, 8], [60, 8], [60, 6]] }, { e: pullUp, sets: [[null, 8], [null, 6]] }] },
    { date: '2026-11-08', ex: [{ e: bench, sets: [[62.5, 5], [60, 9]] }, { e: pullUp, sets: [[10, 5], [null, 8]] }] },
    { date: '2026-11-15', kind: 'abs', ex: [{ e: crunch, sets: [[null, 20], [null, 25]] }, { e: plank, sets: [[null, 60], [null, 45]] }] },
    { date: '2026-11-22', kind: 'stretches', ex: [{ e: toeTouch, sets: [[null, -3]] }] },
    { date: '2026-11-29', kind: 'stretches', ex: [{ e: toeTouch, sets: [[null, -1]] }] },
  ]);

  it('lists exercises with history, most recent first, with the metric each plots', () => {
    const options = exerciseOptions(data);
    expect(options.map((o) => [o.id, o.metric, o.hasE1rm, o.sessions])).toEqual([
      ['toe', 'cm', false, 2],
      ['crunch', 'reps', false, 1],
      ['plank', 'seconds', false, 1],
      ['bench', 'weight', true, 2],
      ['pull', 'weight', false, 2], // a bodyweight lift with added load
    ]);
  });

  it('plots the top set (ties to more reps) and the best est. 1RM per session', () => {
    const points = exercisePoints(data, 'bench');
    expect(points.map((p) => [p.value, p.topReps])).toEqual([
      [60, 8],
      [62.5, 5],
    ]);
    expect(points[0]!.e1rm).toBeCloseTo(76);
    expect(points[1]!.e1rm).toBeCloseTo(78); // 60 × 9 beats 62.5 × 5
  });

  it('treats plain bodyweight as no added load', () => {
    expect(exercisePoints(data, 'pull').map((p) => p.value)).toEqual([0, 10]);
    expect(exercisePoints(data, 'pull')[0]!.e1rm).toBeUndefined();
  });

  it('plots best reps, longest hold, best cm', () => {
    expect(exercisePoints(data, 'crunch').map((p) => p.value)).toEqual([25]);
    expect(exercisePoints(data, 'plank').map((p) => p.value)).toEqual([60]);
    expect(exercisePoints(data, 'toe').map((p) => p.value)).toEqual([-3, -1]);
  });

  it('finds personal records', () => {
    expect(personalRecords(data, 'bench').map((r) => [r.label, Math.round(r.value * 10) / 10, r.reps])).toEqual([
      ['Heaviest set', 62.5, 5],
      ['Best est. 1RM', 78, undefined],
      ['Most volume (kg × reps)', 1320, undefined],
      ['Most reps in a set', 9, undefined],
    ]);
    expect(personalRecords(data, 'pull').map((r) => [r.label, r.value])).toEqual([
      ['Most added load', 10],
      ['Most reps in a set', 8],
    ]);
    expect(personalRecords(data, 'plank').map((r) => [r.label, r.value])).toEqual([
      ['Longest hold', 60],
      ['Most time in a session', 105],
    ]);
    expect(personalRecords(data, 'toe').map((r) => [r.label, r.value])).toEqual([['Best', -1]]);
  });
});

describe('loadStats', () => {
  let db: GymDb | undefined;
  afterEach(async () => {
    db?.close();
    if (db) await Dexie.delete(db.name);
  });

  it('reads only finished sessions and sorts body weights by date', async () => {
    db = createDb(`stats-${newId()}`);
    await db.programs.add({ id: 'p', name: 'P', kind: 'weights', active: true, createdAt: 0 });
    await db.workouts.add({ id: 'w', programId: 'p', name: 'A1', order: 0, archived: false });
    await db.exercises.add(bench);
    const at = jerusalemTime('2026-11-30', 18);
    await db.sessions.bulkAdd([
      { id: 's1', workoutId: 'w', startedAt: at, finishedAt: at + 1, note: '' },
      { id: 's2', workoutId: 'w', startedAt: at + 2, note: '' }, // still open
    ]);
    await db.setLogs.bulkAdd([
      { id: 'a', sessionExerciseId: 'x', sessionId: 's1', exerciseId: 'bench', setIndex: 0, weight: 60, unit: 'kg', reps: 8, side: null },
      { id: 'b', sessionExerciseId: 'y', sessionId: 's2', exerciseId: 'bench', setIndex: 0, weight: 100, unit: 'kg', reps: 8, side: null },
    ]);
    await db.bodyWeights.bulkAdd([
      { id: 'bw2', date: '2026-11-20', kg: 80 },
      { id: 'bw1', date: '2026-11-10', kg: 81 },
    ]);
    const stats = await loadStats(db, NOW);
    expect(stats.weeks.at(-1)!.sessions.weights).toBe(1);
    expect(exercisePoints(stats.input, 'bench').map((p) => p.value)).toEqual([60]);
    expect(stats.bodyWeights.map((b) => b.kg)).toEqual([81, 80]);
  });
});

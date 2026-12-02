import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type GymDb } from '../db/db';
import { newId } from '../db/ids';
import type { Exercise, Id, Photo, Session, SessionExercise, SetLog, WorkoutKind } from '../db/types';
import { jerusalemTime } from '../lib/week';
import { formatChange, formatWeekRange, weekLabel, weekSummaryLine } from './WeekScreens';
import { buildWeeks, lastClosedWeekStart, loadWeeks, type WeeksInput } from './weeks';

const NOW = jerusalemTime('2026-12-01', 18); // Tuesday; week of Sun 29 Nov

const bench: Exercise = { id: 'bench', name: 'Bench press', measure: 'reps', perSide: false, weightUnit: 'kg', archived: false };
const pullUp: Exercise = { id: 'pull', name: 'Pull-up', measure: 'reps', perSide: false, bodyweight: true, weightUnit: 'kg', archived: false };
const plank: Exercise = { id: 'plank', name: 'Plank', measure: 'seconds', perSide: false, bodyweight: true, weightUnit: 'kg', archived: false };

/** Builds input from compact session descriptions. */
function input(
  sessions: {
    date: string;
    kind?: WorkoutKind;
    name?: string;
    finished?: boolean;
    ex: { e: Exercise; sets: [number | null, number][] }[];
  }[],
  extra: Partial<WeeksInput> = {},
): WeeksInput {
  const out: WeeksInput = {
    sessions: [],
    sessionInfo: new Map(),
    sessionExercises: [],
    setLogs: [],
    exercises: [bench, pullUp, plank],
    bodyWeights: [],
    runs: [],
    photos: [],
    now: NOW,
  };
  for (const s of sessions) {
    const session: Session = { id: newId(), workoutId: 'w', startedAt: jerusalemTime(s.date, 18), finishedAt: jerusalemTime(s.date, 19), note: '' };
    out.sessions.push(session);
    out.sessionInfo.set(session.id, { kind: s.kind ?? 'weights', workoutName: s.name ?? 'A1' });
    s.ex.forEach(({ e, sets }, order) => {
      const se: SessionExercise = { id: newId(), sessionId: session.id, exerciseId: e.id, workoutExerciseId: null, exerciseName: e.name, order, note: '' };
      out.sessionExercises.push(se);
      sets.forEach(([weight, amount], setIndex) => {
        const log: SetLog = {
          id: newId(),
          sessionExerciseId: se.id,
          sessionId: session.id,
          exerciseId: e.id,
          setIndex,
          weight,
          unit: 'kg',
          side: null,
          ...(e.measure === 'seconds' ? { seconds: amount } : { reps: amount }),
        };
        out.setLogs.push(log);
      });
    });
  }
  return { ...out, ...extra };
}

const photo = (takenAt: number): Photo => ({ id: newId(), takenAt, blob: new Blob(), thumb: new Blob() });

describe('buildWeeks', () => {
  it('is empty without data', () => {
    expect(buildWeeks(input([]))).toEqual([]);
  });

  it('makes one summary per Sunday–Saturday week, newest first, plus the current week', () => {
    const weeks = buildWeeks(input([{ date: '2026-11-14', ex: [{ e: bench, sets: [[60, 8]] }] }])); // a Saturday
    expect(weeks.map((w) => [w.start, w.end])).toEqual([
      ['2026-11-29', '2026-12-05'],
      ['2026-11-08', '2026-11-14'],
    ]);
    expect(weeks[0]!.sessions).toEqual([]);
    expect(weeks[1]!.sessions).toHaveLength(1);
  });

  it('compares each exercise with the last earlier week it was done', () => {
    const weeks = buildWeeks(
      input([
        { date: '2026-11-15', ex: [{ e: bench, sets: [[60, 8], [60, 8]] }, { e: pullUp, sets: [[null, 8], [null, 6]] }, { e: plank, sets: [[null, 45]] }] },
        { date: '2026-11-24', ex: [{ e: bench, sets: [[62.5, 6], [60, 8]] }, { e: pullUp, sets: [[null, 8], [null, 8]] }] },
        { date: '2026-11-30', ex: [{ e: bench, sets: [[62.5, 6], [60, 8]] }, { e: plank, sets: [[null, 60]] }] },
      ]),
    );
    const [thisWeek, lastWeek, first] = weeks;
    expect(first!.exercises.map((e) => e.change.type)).toEqual(['new', 'new', 'new']);

    const byName = (w: typeof thisWeek) => Object.fromEntries(w!.exercises.map((e) => [e.name, e.change]));
    expect(byName(lastWeek)).toEqual({
      'Bench press': { type: 'weight', deltaWeight: 2.5, unit: 'kg', since: '2026-11-15' },
      'Pull-up': { type: 'amount', delta: 2, since: '2026-11-15' },
    });
    expect(lastWeek!.up).toBe(2);
    // Plank was skipped last week: compared with two weeks ago.
    expect(byName(thisWeek)).toEqual({
      'Bench press': { type: 'same', since: '2026-11-22' },
      Plank: { type: 'amount', delta: 15, since: '2026-11-15' },
    });
  });

  it('uses the best session when an exercise was done twice in a week', () => {
    const weeks = buildWeeks(
      input([
        { date: '2026-11-22', ex: [{ e: bench, sets: [[60, 8]] }] },
        { date: '2026-11-29', name: 'A1', ex: [{ e: bench, sets: [[57.5, 8]] }] },
        { date: '2026-12-01', name: 'A2', ex: [{ e: bench, sets: [[62.5, 5]] }] },
      ]),
    );
    const ex = weeks[0]!.exercises[0]!;
    expect(ex.sets.map((s) => s.weight)).toEqual([62.5]);
    expect(ex.change).toEqual({ type: 'weight', deltaWeight: 2.5, unit: 'kg', since: '2026-11-22' });
    expect(weeks[0]!.sessions.map((s) => s.workoutName)).toEqual(['A1', 'A2']);
  });

  it('counts a drop as down', () => {
    const weeks = buildWeeks(
      input([
        { date: '2026-11-22', ex: [{ e: bench, sets: [[60, 8]] }] },
        { date: '2026-11-30', ex: [{ e: bench, sets: [[60, 6]] }] },
      ]),
    );
    expect(weeks[0]!.down).toBe(1);
    expect(weeks[0]!.exercises[0]!.change).toEqual({ type: 'amount', delta: -2, since: '2026-11-22' });
  });

  it('adds body weight with its change, and photos by the week they were taken', () => {
    const takenEarlier = photo(jerusalemTime('2026-11-10', 9));
    const weeks = buildWeeks(
      input([], {
        bodyWeights: [
          { id: 'a', date: '2026-11-10', kg: 81 },
          { id: 'b', date: '2026-12-01', kg: 80.4 },
        ],
        // Added this week, taken in November: shows in its own week.
        photos: [{ ...takenEarlier, enteredAt: NOW }],
      }),
    );
    expect(weeks.map((w) => w.start)).toEqual(['2026-11-29', '2026-11-08']);
    expect(weeks[0]!.bodyWeight).toEqual({ kg: 80.4, date: '2026-12-01', deltaKg: -0.6 });
    expect(weeks[0]!.photos).toEqual([]);
    expect(weeks[1]!.bodyWeight).toEqual({ kg: 81, date: '2026-11-10' });
    expect(weeks[1]!.photos.map((p) => p.id)).toEqual([takenEarlier.id]);
  });
});

describe('buildWeeks with runs', () => {
  it('adds runs to their week by date, with total km, and a week of runs only', () => {
    const run = (id: string, date: string, distanceKm: number) => ({ id, date, distanceKm, durationSec: distanceKm * 330, note: '' });
    const weeks = buildWeeks(
      input([{ date: '2026-11-30', ex: [{ e: bench, sets: [[60, 8]] }] }], {
        runs: [run('b', '2026-12-01', 10), run('a', '2026-11-29', 5.5), run('old', '2026-11-10', 3)],
      }),
    );
    expect(weeks.map((w) => w.start)).toEqual(['2026-11-29', '2026-11-08']);
    expect(weeks[0]!.runs.map((r) => r.id)).toEqual(['a', 'b']);
    expect(weeks[0]!.runKm).toBe(15.5);
    expect(weekSummaryLine(weeks[0]!)).toBe('1 workout · 2 runs, 15.5 km');
    expect(weekSummaryLine(weeks[1]!)).toBe('1 run, 3 km');
  });
});

describe('loadWeeks', () => {
  const dbs: { db: GymDb; name: string }[] = [];
  afterEach(async () => {
    for (const { db, name } of dbs.splice(0)) {
      db.close();
      await Dexie.delete(name);
    }
  });

  it('reads kinds and workout names, skips open sessions and never writes', async () => {
    const name = `test-${newId()}`;
    const db = createDb(name);
    dbs.push({ db, name });
    const absProgram = newId();
    await db.programs.add({ id: absProgram, name: 'Abs', kind: 'abs', active: true, createdAt: 0 });
    await db.workouts.add({ id: 'w-abs', programId: absProgram, name: 'Core', order: 0, archived: false });
    await db.exercises.add(plank);
    const add = async (id: Id, finished: boolean) => {
      const startedAt = jerusalemTime('2026-11-30', 18);
      await db.sessions.add({ id, workoutId: 'w-abs', startedAt, ...(finished && { finishedAt: startedAt + 1 }), note: '' });
      await db.sessionExercises.add({ id: `${id}-se`, sessionId: id, exerciseId: plank.id, workoutExerciseId: null, exerciseName: 'Plank', order: 0, note: '' });
      await db.setLogs.add({ id: `${id}-set`, sessionExerciseId: `${id}-se`, sessionId: id, exerciseId: plank.id, setIndex: 0, weight: null, unit: 'kg', seconds: 60, side: null, doneAt: startedAt });
    };
    await add('done', true);
    await add('open', false);

    const before = await db.setLogs.count();
    const weeks = await loadWeeks(db, NOW);
    expect(weeks).toHaveLength(1);
    expect(weeks[0]!.sessions).toEqual([{ id: 'done', kind: 'abs', workoutName: 'Core', startedAt: jerusalemTime('2026-11-30', 18) }]);
    expect(weeks[0]!.exercises.map((e) => [e.kind, e.sessionId])).toEqual([['abs', 'done']]);
    expect(await db.setLogs.count()).toBe(before);
  });
});

describe('week labels', () => {
  it('names weeks and formats changes', () => {
    expect(lastClosedWeekStart(NOW)).toBe('2026-11-22');
    expect(weekLabel('2026-11-29', NOW)).toBe('This week');
    expect(weekLabel('2026-11-22', NOW)).toBe('Last week');
    expect(weekLabel('2026-11-15', NOW)).toBe('15 Nov – 21 Nov');
    expect(formatWeekRange('2025-12-28', NOW)).toBe('28 Dec – 3 Jan 2026');
    expect(formatChange({ type: 'weight', deltaWeight: 2.5, unit: 'kg', since: '' }, 'reps')).toBe('+2.5 kg');
    expect(formatChange({ type: 'amount', delta: -1, since: '' }, 'reps')).toBe('−1 rep');
    expect(formatChange({ type: 'amount', delta: 15, since: '' }, 'seconds')).toBe('+15s');
    expect(formatChange({ type: 'new' }, 'reps')).toBe('new');
  });

  it('summarizes a week in one line', () => {
    const [week] = buildWeeks(
      input(
        [
          { date: '2026-11-22', ex: [{ e: bench, sets: [[60, 8]] }] },
          { date: '2026-11-30', ex: [{ e: bench, sets: [[62.5, 8]] }] },
          { date: '2026-12-01', ex: [] },
        ],
        { bodyWeights: [{ id: 'a', date: '2026-11-22', kg: 81 }, { id: 'b', date: '2026-11-29', kg: 80.5 }], photos: [photo(NOW)] },
      ),
    );
    expect(weekSummaryLine(week!)).toBe('2 workouts · 80.5 kg (−0.5) · 1 up · 1 photo');
  });
});

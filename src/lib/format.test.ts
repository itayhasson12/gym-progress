import { describe, expect, it } from 'vitest';
import type { SetLog, WeightUnit } from '../db/types';
import { formatDuration, formatTarget, formatWeight, parseDuration, parseNumber, summarizeSets } from './format';

const set = (weight: number | null, reps?: number, seconds?: number, unit: WeightUnit = 'kg'): SetLog => ({
  id: 'x',
  sessionExerciseId: 'x',
  sessionId: 'x',
  exerciseId: 'x',
  setIndex: 0,
  weight,
  unit,
  reps,
  seconds,
  side: null,
});

describe('format', () => {
  it('durations', () => {
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(90)).toBe('1:30');
    expect(formatDuration(180)).toBe('3:00');
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration('90s')).toBe(90);
    expect(parseDuration('2m')).toBe(120);
    expect(parseDuration('')).toBeUndefined();
    expect(parseDuration('abc')).toBeNaN();
  });

  it('numbers accept a decimal comma', () => {
    expect(parseNumber('62,5')).toBe(62.5);
    expect(parseNumber('')).toBeUndefined();
    expect(parseNumber('62.')).toBe(62);
  });

  it('weights, including bodyweight added load', () => {
    expect(formatWeight(60, false)).toBe('60 kg');
    expect(formatWeight(null, true)).toBe('BW');
    expect(formatWeight(10, true)).toBe('BW+10');
    expect(formatWeight(-20, true)).toBe('BW−20');
  });

  it('targets', () => {
    expect(formatTarget({ targetSets: 3, repMin: 5, repMax: 8 }, 'reps')).toBe('3 × 5–8');
    expect(formatTarget({ targetSets: 3, repMin: 8, repMax: 8 }, 'reps')).toBe('3 × 8');
    expect(formatTarget({ targetSets: 3, targetSeconds: 45 }, 'seconds')).toBe('3 × 45s');
    expect(formatTarget({ targetSets: 2 }, 'reps')).toBe('2 sets');
  });

  it('set summaries like the notes', () => {
    expect(summarizeSets([set(null, 8), set(null, 8), set(null, 5)], 'reps', true, 'kg')).toBe('BW — 8, 8, 5');
    expect(summarizeSets([set(60, 8), set(62.5, 6)], 'reps', false, 'kg')).toBe('60 kg × 8, 62.5 kg × 6');
    expect(summarizeSets([set(null, undefined, 45), set(null, undefined, 40)], 'seconds', true, 'kg')).toBe('45s, 40s');
  });
});

import { describe, expect, it } from 'vitest';
import { formatWeight, summarizeSets } from './format';
import { convertWeight, formatWeightNumber, inUnit, KG_PER_LB, roundForEntry, weightIn } from './units';
import type { SetLog, WeightUnit } from '../db/types';

const set = (weight: number | null, unit: WeightUnit, reps = 8): SetLog => ({
  id: 'x',
  sessionExerciseId: 'x',
  sessionId: 'x',
  exerciseId: 'x',
  setIndex: 0,
  weight,
  unit,
  reps,
  side: null,
});

describe('weight units', () => {
  it('converts at full precision with the exact factor', () => {
    expect(KG_PER_LB).toBe(0.45359237);
    expect(convertWeight(100, 'lb', 'kg')).toBeCloseTo(45.359237, 10);
    expect(convertWeight(20, 'kg', 'lb')).toBeCloseTo(44.0924524, 6);
    expect(convertWeight(null, 'kg', 'lb')).toBeNull();
    expect(convertWeight(-20, 'kg', 'kg')).toBe(-20);
  });

  it('round-trips kg → lb → kg without drift', () => {
    for (const kg of [0, 1.25, 20, 61.25, 62.5, 142.5, -20]) {
      expect(convertWeight(convertWeight(kg, 'kg', 'lb'), 'lb', 'kg')).toBeCloseTo(kg, 10);
      expect(formatWeightNumber(convertWeight(convertWeight(kg, 'kg', 'lb'), 'lb', 'kg'))).toBe(formatWeightNumber(kg));
    }
  });

  it('shows 1 decimal with no trailing .0, keeping a typed 1.25', () => {
    expect(formatWeightNumber(44.0924524)).toBe('44.1');
    expect(formatWeightNumber(20)).toBe('20');
    expect(formatWeightNumber(45.00000001)).toBe('45');
    expect(formatWeightNumber(61.25)).toBe('61.25');
    expect(formatWeightNumber(22.6796185)).toBe('22.7');
    expect(roundForEntry(22.6796185)).toBe(22.7);
  });

  it('reads a set in any unit without changing it', () => {
    const lb = set(50, 'lb');
    expect(weightIn(lb, 'kg')).toBeCloseTo(22.6796185, 6);
    expect(inUnit(lb, 'lb')).toBe(lb);
    const asKg = inUnit(lb, 'kg');
    expect(asKg.unit).toBe('kg');
    expect(lb).toEqual(set(50, 'lb')); // the original is untouched
  });

  it('formats weights in the unit they are shown in', () => {
    expect(formatWeight(22.5, false, 'lb')).toBe('22.5 lb');
    expect(formatWeight(60, false, 'kg')).toBe('60 kg');
    expect(formatWeight(10, true, 'lb')).toBe('BW+10 lb');
    expect(formatWeight(-20, true, 'kg')).toBe('BW−20');
    expect(formatWeight(null, true, 'lb')).toBe('BW');
  });

  it('summarizes old kg sets in the exercise’s current unit', () => {
    expect(summarizeSets([set(50, 'lb'), set(50, 'lb', 6)], 'reps', false, 'lb')).toBe('50 lb — 8, 6');
    // Logged in kg before the exercise was switched to lb: shown converted.
    expect(summarizeSets([set(20, 'kg'), set(20, 'kg', 6)], 'reps', false, 'lb')).toBe('44.1 lb — 8, 6');
    expect(summarizeSets([set(20, 'kg'), set(45, 'lb')], 'reps', false, 'lb')).toBe('44.1 lb × 8, 45 lb × 8');
  });
});

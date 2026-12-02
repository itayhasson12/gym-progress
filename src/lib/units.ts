// Weight units. Each exercise has a unit (kg, or lb for e.g. cable stacks);
// each set stores the value and unit exactly as entered. Everything shown
// (display, placeholders, weekly deltas, stats) converts to the exercise's
// current unit at full precision and only rounds for display. Converted
// values are never written back to old logs.

import type { SetLog, WeightUnit } from '../db/types';

/** Exactly, by definition. */
export const KG_PER_LB = 0.45359237;

/** Converts a weight between units at full precision. null (bodyweight) stays null. */
export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number;
export function convertWeight(value: number | null, from: WeightUnit, to: WeightUnit): number | null;
export function convertWeight(value: number | null, from: WeightUnit, to: WeightUnit): number | null {
  if (value === null || from === to) return value;
  return from === 'lb' ? value * KG_PER_LB : value / KG_PER_LB;
}

/** A set's weight in the given unit (rows from before units existed are kg). */
export function weightIn(set: Pick<SetLog, 'weight' | 'unit'>, unit: WeightUnit): number | null {
  return convertWeight(set.weight, set.unit ?? 'kg', unit);
}

/** A set with its weight converted to `unit`, for computing, never for saving. */
export function inUnit<T extends Pick<SetLog, 'weight' | 'unit'>>(set: T, unit: WeightUnit): T {
  return set.unit === unit ? set : { ...set, weight: weightIn(set, unit), unit };
}

/**
 * A weight for display: 1 decimal, no trailing ".0" (44.0925 → "44.1", 20 → "20").
 * A value typed with two decimals (a 1.25 plate) keeps them: 61.25 → "61.25".
 */
export function formatWeightNumber(n: number): string {
  const hundredths = Math.round(n * 100);
  if (Math.abs(n * 100 - hundredths) < 1e-6) return String(hundredths / 100);
  return String(Math.round(n * 10) / 10);
}

/**
 * A weight rounded the way it's shown, as a number to store when a converted
 * placeholder is accepted (what the user saw is what gets saved).
 */
export function roundForEntry(n: number): number {
  return Number(formatWeightNumber(n));
}

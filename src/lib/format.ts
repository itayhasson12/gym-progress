import type { EpochMs, Measure, SetLog, WeightUnit } from '../db/types';
import { formatWeightNumber, weightIn } from './units';

const TIME_ZONE = 'Asia/Jerusalem';

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: TIME_ZONE,
});
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeStyle: 'short', timeZone: TIME_ZONE });

/** "Sun 29 Nov" */
export function formatDay(ms: EpochMs): string {
  return dayFormat.format(new Date(ms));
}

const dayYearFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: TIME_ZONE,
});
const yearFormat = new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: TIME_ZONE });

/** "Sun 29 Nov", or "Sun 29 Nov 2025" when it's not this year. */
export function formatDate(ms: EpochMs, now: EpochMs = Date.now()): string {
  return yearFormat.format(new Date(ms)) === yearFormat.format(new Date(now))
    ? dayFormat.format(new Date(ms))
    : dayYearFormat.format(new Date(ms));
}

/** A change in kg: "+0.4", "−1.25", "±0". */
export function formatDelta(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  if (rounded === 0) return '±0';
  return rounded > 0 ? `+${formatNumber(rounded)}` : `−${formatNumber(-rounded)}`;
}

/** "18:05" */
export function formatTime(ms: EpochMs): string {
  return timeFormat.format(new Date(ms));
}

/** Up to two decimals, no trailing zeros: 62.5, 60, 1.25 */
export function formatNumber(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 45 → "45s", 90 → "1:30", 180 → "3:00" */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A countdown: always m:ss. */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Accepts "90", "90s", "1:30", "2m", "2 min". undefined = empty, NaN = invalid. */
export function parseDuration(text: string): number | undefined {
  const t = text.trim().toLowerCase();
  if (t === '') return undefined;
  const clock = /^(\d+):([0-5]?\d)$/.exec(t);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const minutes = /^(\d+(?:\.\d+)?)\s*m(?:in)?$/.exec(t);
  if (minutes) return Math.round(Number(minutes[1]) * 60);
  const seconds = /^(\d+)\s*s?$/.exec(t);
  if (seconds) return Number(seconds[1]);
  return Number.NaN;
}

/** Parses a typed number; accepts a comma as the decimal point. undefined = empty. */
export function parseNumber(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '' || t === '-' || t === '.') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * A weight, already in `unit`: "60 kg", "22.5 lb". For bodyweight exercises
 * it's the added load: null → "BW", 10 → "BW+10", -20 → "BW−20" (in lb:
 * "BW+10 lb"). Rounded to 1 decimal for display (see formatWeightNumber).
 */
export function formatWeight(weight: number | null, bodyweight: boolean, unit: WeightUnit = 'kg'): string {
  if (weight === null) return 'BW';
  if (bodyweight) {
    if (weight === 0) return 'BW';
    const suffix = unit === 'kg' ? '' : ` ${unit}`;
    return weight > 0 ? `BW+${formatWeightNumber(weight)}${suffix}` : `BW−${formatWeightNumber(-weight)}${suffix}`;
  }
  return `${formatWeightNumber(weight)} ${unit}`;
}

export interface TargetLike {
  targetSets?: number;
  repMin?: number;
  repMax?: number;
  targetSeconds?: number;
}

/** The SetLog field a measure is logged in. */
export function amountFieldOf(measure: Measure): 'reps' | 'seconds' | 'cm' {
  return measure;
}

/** 8 → "8 cm", -3.5 → "−3.5 cm" */
export function formatCm(cm: number): string {
  return cm < 0 ? `−${formatNumber(-cm)} cm` : `${formatNumber(cm)} cm`;
}

/** "3 × 5–8", "3 × 8", "3 × 45s", "3 sets"; per side: "2 × 50s / side" */
export function formatTarget(t: TargetLike, measure: Measure, perSide = false): string {
  const text = formatTargetOnly(t, measure);
  return perSide && text ? `${text} / side` : text;
}

function formatTargetOnly(t: TargetLike, measure: Measure): string {
  const sets = t.targetSets;
  let amount = '';
  if (measure === 'cm') {
    // A measurement: no target amount.
  } else if (measure === 'seconds') {
    if (t.targetSeconds) amount = formatDuration(t.targetSeconds);
  } else if (t.repMin !== undefined && t.repMax !== undefined && t.repMax !== t.repMin) {
    amount = `${t.repMin}–${t.repMax}`;
  } else if (t.repMin !== undefined || t.repMax !== undefined) {
    amount = String(t.repMin ?? t.repMax);
  }
  if (sets && amount) return `${sets} × ${amount}`;
  if (sets) return `${sets} ${sets === 1 ? 'set' : 'sets'}`;
  return amount;
}

function amountOf(set: Pick<SetLog, 'reps' | 'seconds' | 'cm'>, measure: Measure): string {
  if (measure === 'cm') return set.cm === undefined ? '–' : formatCm(set.cm);
  if (measure === 'seconds') return set.seconds === undefined ? '–' : formatDuration(set.seconds);
  return set.reps === undefined ? '–' : String(set.reps);
}

/**
 * Logged sets the way the notes had them:
 * "60 kg — 8, 8, 5" when the weight is the same, else "60 × 8, 62.5 × 6".
 * Weights are shown in `unit`, the exercise's current one (sets logged in the
 * other unit are converted for display).
 */
export function summarizeSets(sets: SetLog[], measure: Measure, bodyweight: boolean, unit: WeightUnit): string {
  if (sets.length === 0) return '';
  // Per-side exercises: "L 50s, 50s · R 45s, 50s".
  if (sets.some((s) => s.side !== null)) {
    const bySide = (side: 'L' | 'R') => sets.filter((s) => s.side === side).sort((a, b) => a.setIndex - b.setIndex);
    return (['L', 'R'] as const)
      .filter((side) => bySide(side).length > 0)
      .map((side) => `${side} ${summarizeSets(bySide(side).map((s) => ({ ...s, side: null })), measure, bodyweight, unit)}`)
      .join(' · ');
  }
  const weights = sets.map((s) => formatWeight(weightIn(s, unit), bodyweight, unit));
  const amounts = sets.map((s) => amountOf(s, measure));
  if (weights.every((w) => w === weights[0])) {
    // Plain bodyweight holds (planks, stretches) and measurements don't need "BW —".
    if (weights[0] === 'BW' && measure !== 'reps') return amounts.join(', ');
    return `${weights[0]} — ${amounts.join(', ')}`;
  }
  return sets.map((_, i) => `${weights[i]} × ${amounts[i]}`).join(', ');
}

// Calendar dates and weeks in Asia/Jerusalem, whatever the device's time zone.
// A week runs Sunday 00:00 to Saturday 23:59 (docs/spec.md).

import type { EpochMs, IsoDate } from '../db/types';

const TIME_ZONE = 'Asia/Jerusalem';
const DAY_MS = 24 * 60 * 60 * 1000;

const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function zoned(ms: EpochMs): { y: number; m: number; d: number; h: number; min: number; s: number } {
  const get = (type: string) =>
    Number(partsFormat.formatToParts(new Date(ms)).find((p) => p.type === type)?.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), s: get('second') };
}

/** Jerusalem's offset from UTC at that moment, in ms (e.g. +2h or +3h). */
function offsetAt(ms: EpochMs): number {
  const z = zoned(ms);
  const asUtc = Date.UTC(z.y, z.m - 1, z.d, z.h, z.min, z.s);
  return asUtc - (ms - (ms % 1000));
}

/** 'YYYY-MM-DD' of that moment in Jerusalem. */
export function isoDateOf(ms: EpochMs): IsoDate {
  const z = zoned(ms);
  return `${z.y}-${String(z.m).padStart(2, '0')}-${String(z.d).padStart(2, '0')}`;
}

function parseIsoDate(date: IsoDate): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Not a date: ${date}`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** The moment it's hh:mm on that date in Jerusalem. */
export function jerusalemTime(date: IsoDate, hour = 0, minute = 0): EpochMs {
  const { y, m, d } = parseIsoDate(date);
  const wallAsUtc = Date.UTC(y, m - 1, d, hour, minute);
  // The offset depends on the moment we're looking for; two passes settle it.
  let guess = wallAsUtc - offsetAt(wallAsUtc);
  guess = wallAsUtc - offsetAt(guess);
  return guess;
}

/** 0 = Sunday ... 6 = Saturday, for that date. */
function weekdayOf(date: IsoDate): number {
  const { y, m, d } = parseIsoDate(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Adds days to a calendar date. */
export function addDays(date: IsoDate, days: number): IsoDate {
  const { y, m, d } = parseIsoDate(date);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole calendar days (Jerusalem) from `from` to `to`: today = 0, yesterday = 1. */
export function daysBetween(from: EpochMs, to: EpochMs): number {
  return Math.round((Date.parse(isoDateOf(to)) - Date.parse(isoDateOf(from))) / DAY_MS);
}

/** The Sunday that starts the week of that moment, as a date. */
export function weekStartDate(ms: EpochMs): IsoDate {
  const date = isoDateOf(ms);
  return addDays(date, -weekdayOf(date));
}

/** Sunday 00:00 (Jerusalem) of the week that contains that moment. */
export function weekStart(ms: EpochMs): EpochMs {
  return jerusalemTime(weekStartDate(ms));
}

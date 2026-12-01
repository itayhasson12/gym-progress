import { describe, expect, it } from 'vitest';
import { addDays, isoDateOf, jerusalemTime, weekStart, weekStartDate } from './week';

describe('week helpers (Asia/Jerusalem)', () => {
  it('converts a Jerusalem wall time to a moment, winter (UTC+2) and summer (UTC+3)', () => {
    expect(new Date(jerusalemTime('2026-12-01')).toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(new Date(jerusalemTime('2026-07-01', 12, 30)).toISOString()).toBe('2026-07-01T09:30:00.000Z');
  });

  it('gives the Jerusalem date, not the UTC one', () => {
    // 23:30 UTC on Nov 30 is already Dec 1 in Jerusalem.
    expect(isoDateOf(Date.parse('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
  });

  it('starts weeks on Sunday 00:00', () => {
    // Tue 1 Dec 2026 → Sun 29 Nov 2026
    expect(weekStartDate(Date.parse('2026-12-01T10:00:00Z'))).toBe('2026-11-29');
    // Saturday 23:59 still belongs to the week that started on Sunday.
    const sat = jerusalemTime('2026-12-05', 23, 59);
    expect(weekStartDate(sat)).toBe('2026-11-29');
    // One minute later is the next week.
    expect(weekStart(sat + 60_000)).toBe(jerusalemTime('2026-12-06'));
    // A Sunday is its own week start.
    expect(weekStartDate(jerusalemTime('2026-12-06', 0, 0))).toBe('2026-12-06');
  });

  it('handles weeks across daylight saving changes', () => {
    // Israel's clocks go back on the last Sunday of October (25 Oct 2026).
    expect(weekStart(jerusalemTime('2026-10-28', 12))).toBe(jerusalemTime('2026-10-25'));
    expect(new Date(jerusalemTime('2026-10-25')).toISOString()).toBe('2026-10-24T21:00:00.000Z');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

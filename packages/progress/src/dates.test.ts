import { describe, expect, it } from 'vitest';
import { addDays, dayOfWeek, diffDays, fromEpochDay, toEpochDay } from './dates.js';

describe('dates', () => {
  it('round-trips epoch days', () => {
    expect(toEpochDay('1970-01-01')).toBe(0);
    expect(fromEpochDay(toEpochDay('2026-03-20'))).toBe('2026-03-20');
  });

  it('adds days across month and leap-year boundaries', () => {
    expect(addDays('2026-03-20', 23)).toBe('2026-04-12');
    expect(addDays('2024-02-28', 2)).toBe('2024-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('diffs and names weekdays', () => {
    expect(diffDays('2026-03-02', '2026-03-09')).toBe(7);
    expect(diffDays('2026-03-09', '2026-03-02')).toBe(-7);
    expect(dayOfWeek('2026-03-02')).toBe(1);
    expect(dayOfWeek('2026-03-01')).toBe(0);
  });

  it('rejects malformed and impossible dates', () => {
    for (const bad of ['2026-3-2', '2026-02-30', '2026-13-01', 'tomorrow', '']) {
      expect(() => toEpochDay(bad)).toThrow(
        expect.objectContaining({ code: 'PROGRESS_INPUT_INVALID' }) as Error,
      );
    }
    expect(() => addDays('2026-03-02', 1.5)).toThrow(/safe integer/u);
    expect(() => fromEpochDay(0.5)).toThrow(/safe integer/u);
  });
});

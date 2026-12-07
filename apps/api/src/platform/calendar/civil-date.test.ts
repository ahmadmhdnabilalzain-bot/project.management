import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addDubaiDays,
  civilDate,
  daysBetween,
  dubaiDateOf,
  InvalidCivilDateError,
  isoWeekday,
} from './civil-date.js';

describe('civilDate', () => {
  it.each(['2026-12-07', '2024-02-29', '2000-02-29', '1970-01-01'])('accepts %s', (text) => {
    expect(civilDate(text)).toBe(text);
  });

  it.each([
    '2026-02-30',
    '2025-02-29',
    '1900-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-12-32',
    '2026-1-5',
    '26-12-07',
    '2026-12-07T00:00:00Z',
    '',
    ' 2026-12-07',
  ])('rejects %j', (text) => {
    expect(() => civilDate(text)).toThrow(InvalidCivilDateError);
  });
});

describe('isoWeekday', () => {
  it.each([
    ['2026-12-07', 1], // Monday
    ['2026-12-08', 2],
    ['2026-12-11', 5], // Friday
    ['2026-12-12', 6], // Saturday
    ['2026-12-13', 7], // Sunday
    ['1970-01-01', 4], // Thursday
    ['1969-12-31', 3], // before the epoch
    ['2024-02-29', 4],
  ] as const)('%s is weekday %i', (text, weekday) => {
    expect(isoWeekday(civilDate(text))).toBe(weekday);
  });
});

describe('addDays and daysBetween', () => {
  it('crosses month, year and leap-day boundaries', () => {
    expect(addDays(civilDate('2026-12-31'), 1)).toBe('2027-01-01');
    expect(addDays(civilDate('2024-02-28'), 1)).toBe('2024-02-29');
    expect(addDays(civilDate('2025-02-28'), 1)).toBe('2025-03-01');
    expect(addDays(civilDate('2027-01-01'), -1)).toBe('2026-12-31');
  });

  it('round-trips for any date and offset', () => {
    const dates = fc
      .date({ min: new Date('1990-01-01'), max: new Date('2100-12-31'), noInvalidDate: true })
      .map((date) => civilDate(date.toISOString().slice(0, 10)));
    fc.assert(
      fc.property(dates, fc.integer({ min: -20_000, max: 20_000 }), (date, offset) => {
        const moved = addDays(date, offset);
        return daysBetween(date, moved) === offset && addDays(moved, -offset) === date;
      }),
    );
  });
});

describe('Asia/Dubai handling', () => {
  it('reads the Dubai date of an instant across midnight', () => {
    // Dubai is UTC+4: 19:59:59Z is 23:59:59 on the same day, 20:00:00Z is 00:00:00 the next day.
    expect(dubaiDateOf(new Date('2026-12-06T19:59:59.999Z'))).toBe('2026-12-06');
    expect(dubaiDateOf(new Date('2026-12-06T20:00:00.000Z'))).toBe('2026-12-07');
    expect(dubaiDateOf(new Date('2026-12-07T00:00:00.000Z'))).toBe('2026-12-07');
    expect(dubaiDateOf(new Date('2026-12-07T19:59:59.999Z'))).toBe('2026-12-07');
  });

  it('crosses a year boundary in Dubai before it does in UTC', () => {
    expect(dubaiDateOf(new Date('2026-12-31T20:00:00.000Z'))).toBe('2027-01-01');
  });

  it('has no daylight saving: the offset is the same in summer and winter', () => {
    expect(dubaiDateOf(new Date('2026-06-30T20:00:00.000Z'))).toBe('2026-07-01');
    expect(dubaiDateOf(new Date('2026-12-31T20:00:00.000Z'))).toBe('2027-01-01');
  });

  it('refuses an invalid instant', () => {
    expect(() => dubaiDateOf(new Date('nope'))).toThrow(RangeError);
    expect(() => addDubaiDays(new Date('nope'), 1)).toThrow(RangeError);
  });

  it('moves an instant by whole days, keeping the time of day', () => {
    expect(addDubaiDays(new Date('2026-12-07T06:30:00.000Z'), 3).toISOString()).toBe(
      '2026-12-10T06:30:00.000Z',
    );
    expect(addDubaiDays(new Date('2026-12-07T06:30:00.000Z'), -7).toISOString()).toBe(
      '2026-11-30T06:30:00.000Z',
    );
  });
});

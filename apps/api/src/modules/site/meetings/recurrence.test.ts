import { describe, expect, it } from 'vitest';
import { civilDate } from '../../../platform/calendar/index.js';
import { nextOccurrence, occurrence, parseRecurrence } from './recurrence.js';

const day = civilDate;

describe('parseRecurrence', () => {
  it('reads the frequency and the interval, one when it is not said', () => {
    expect(parseRecurrence('FREQ=WEEKLY')).toEqual({ frequency: 'WEEKLY', interval: 1 });
    expect(parseRecurrence('FREQ=MONTHLY;INTERVAL=3')).toEqual({
      frequency: 'MONTHLY',
      interval: 3,
    });
  });

  it.each(['FREQ=DAILY', 'FREQ=WEEKLY;INTERVAL=0', 'FREQ=WEEKLY;BYDAY=MO', ''])(
    'refuses %j',
    (rule) => {
      expect(() => parseRecurrence(rule)).toThrow(RangeError);
    },
  );
});

describe('occurrences', () => {
  it('steps by weeks across a month end', () => {
    const fortnightly = parseRecurrence('FREQ=WEEKLY;INTERVAL=2');
    expect(occurrence(day('2026-12-22'), fortnightly, 1)).toBe('2027-01-05');
  });

  it('keeps the day of the month after a shorter month', () => {
    const monthly = parseRecurrence('FREQ=MONTHLY');
    expect([1, 2].map((n) => occurrence(day('2027-01-31'), monthly, n))).toEqual([
      '2027-02-28',
      '2027-03-31',
    ]);
  });

  it('finds the first one after a day, never the day itself', () => {
    const weekly = parseRecurrence('FREQ=WEEKLY');
    expect(nextOccurrence(day('2026-12-01'), weekly, day('2026-12-08'))).toBe('2026-12-15');
    expect(nextOccurrence(day('2026-12-01'), weekly, day('2026-11-01'))).toBe('2026-12-01');
  });
});

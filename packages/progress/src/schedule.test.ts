import { describe, expect, it } from 'vitest';
import { createCalendar } from './calendar.js';
import {
  FORECAST_MAX_WEEKS,
  carryForwardFinish,
  forecastDate,
  forecastDaysToComplete,
  isFloatConsumed,
  lagMilliWorkingDays,
} from './schedule.js';

const calendar = createCalendar({ nonWorkingWeekdays: [0, 6], holidays: [] });

describe('lag', () => {
  it('is 0 when the leaf is on or ahead of plan', () => {
    expect(lagMilliWorkingDays(500_000, 500_000, 20)).toBe(0);
    expect(lagMilliWorkingDays(400_000, 900_000, 20)).toBe(0);
  });

  it('floors the thousandths', () => {
    // 1 ppm behind over 20 working days is 0.00002 days: floors to 0 thousandths.
    expect(lagMilliWorkingDays(1, 0, 20)).toBe(0);
    // 100,001 ppm over 10 days = 1.00001 days: 1,000 thousandths.
    expect(lagMilliWorkingDays(100_001, 0, 10)).toBe(1000);
  });

  it('refuses floats and out-of-range ppm', () => {
    expect(() => lagMilliWorkingDays(0.5, 0, 1)).toThrow(/safe integer/u);
    expect(() => lagMilliWorkingDays(1_000_001, 0, 1)).toThrow(/between/u);
  });
});

describe('float and carry-forward finish', () => {
  it('compares lag with float in thousandths, and says nothing without float data', () => {
    expect(isFloatConsumed(3000, 3)).toBe(true);
    expect(isFloatConsumed(2999, 3)).toBe(false);
    expect(isFloatConsumed(5000, null)).toBeNull();
  });

  it('moves the finish later by the lag rounded up to whole working days', () => {
    expect(carryForwardFinish(calendar, '2026-03-13', 0)).toBe('2026-03-13');
    expect(carryForwardFinish(calendar, '2026-03-13', 3000)).toBe('2026-03-18');
    expect(carryForwardFinish(calendar, '2026-03-13', 3001)).toBe('2026-03-19');
    expect(() => carryForwardFinish(calendar, '2026-03-13', -1)).toThrow(/negative/u);
  });
});

describe('forecastDaysToComplete', () => {
  it('rounds half up once, from the exact fraction', () => {
    // 5,200 bp left at 1,600 bp a week: 22.75 days rounds to 23.
    expect(forecastDaysToComplete({ currentBp: 4800, earlierBp: 0, weeksBetween: 3 })).toEqual({
      kind: 'days',
      days: 23,
    });
    // 1,000 bp left at 1,245 bp over 4 weeks: 28,000 / 1,245 = 22.49 days. Rounding a milli-day
    // value first (22,490 -> 22.5 -> 23) is not what the exact fraction gives.
    expect(forecastDaysToComplete({ currentBp: 9000, earlierBp: 7755, weeksBetween: 4 })).toEqual({
      kind: 'days',
      days: 22,
    });
  });

  it('gives no forecast for a zero or negative rate, never infinity', () => {
    expect(forecastDaysToComplete({ currentBp: 3000, earlierBp: 3000, weeksBetween: 4 })).toEqual({
      kind: 'none',
    });
    expect(forecastDaysToComplete({ currentBp: 2000, earlierBp: 3000, weeksBetween: 4 })).toEqual({
      kind: 'none',
    });
  });

  it('is 0 days when the work is already complete', () => {
    expect(forecastDaysToComplete({ currentBp: 10_000, earlierBp: 9000, weeksBetween: 1 })).toEqual(
      { kind: 'days', days: 0 },
    );
  });

  it('looks back 1 to 4 weeks only', () => {
    expect(FORECAST_MAX_WEEKS).toBe(4);
    expect(() => forecastDaysToComplete({ currentBp: 5, earlierBp: 0, weeksBetween: 0 })).toThrow(
      /between/u,
    );
    expect(() => forecastDaysToComplete({ currentBp: 5, earlierBp: 0, weeksBetween: 5 })).toThrow(
      /between/u,
    );
    expect(() => forecastDaysToComplete({ currentBp: 5.5, earlierBp: 0, weeksBetween: 1 })).toThrow(
      /safe integer/u,
    );
  });

  it('turns days into a date, or null when there is no forecast', () => {
    expect(forecastDate('2026-03-20', { kind: 'days', days: 23 })).toBe('2026-04-12');
    expect(forecastDate('2026-03-20', { kind: 'none' })).toBeNull();
  });
});

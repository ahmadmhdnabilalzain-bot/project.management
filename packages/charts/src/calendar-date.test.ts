import { describe, expect, it } from 'vitest';
import { parseCalendarDate } from './calendar-date.js';
import { ChartDataError } from './errors.js';

describe('parseCalendarDate', () => {
  it('reads a calendar date as the UTC midnight of that day', () => {
    expect(new Date(parseCalendarDate('2026-03-06', 'x')).toISOString()).toBe(
      '2026-03-06T00:00:00.000Z',
    );
  });

  it.each(['2026-02-30', '2026-13-01', '2026-3-6', '06/03/2026', '2026-03-06T00:00:00Z', ''])(
    'rejects %j with CHART_INVALID_DATE',
    (value) => {
      expect(() => parseCalendarDate(value, 'point 3')).toThrow(ChartDataError);
      try {
        parseCalendarDate(value, 'point 3');
      } catch (error) {
        expect((error as ChartDataError).code).toBe('CHART_INVALID_DATE');
        expect((error as ChartDataError).message).toContain('point 3');
      }
    },
  );

  it('accepts 29 February in a leap year only', () => {
    expect(() => parseCalendarDate('2028-02-29', 'x')).not.toThrow();
    expect(() => parseCalendarDate('2027-02-29', 'x')).toThrow(ChartDataError);
  });
});

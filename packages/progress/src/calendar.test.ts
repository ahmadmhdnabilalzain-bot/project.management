import { describe, expect, it } from 'vitest';
import { addWorkingDays, countWorkingDays, createCalendar } from './calendar.js';

/** Example calendar: Saturday and Sunday off, plus one holiday on Wednesday 2026-03-11. */
const calendar = createCalendar({ nonWorkingWeekdays: [0, 6], holidays: ['2026-03-11'] });

describe('calendar', () => {
  it('knows working days, weekends and holidays', () => {
    expect(calendar.isWorkingDay('2026-03-02')).toBe(true);
    expect(calendar.isWorkingDay('2026-03-07')).toBe(false);
    expect(calendar.isWorkingDay('2026-03-11')).toBe(false);
  });

  it('counts working days inclusively', () => {
    expect(countWorkingDays(calendar, '2026-03-02', '2026-03-06')).toBe(5);
    expect(countWorkingDays(calendar, '2026-03-02', '2026-03-13')).toBe(9);
    expect(countWorkingDays(calendar, '2026-03-07', '2026-03-08')).toBe(0);
    expect(countWorkingDays(calendar, '2026-03-06', '2026-03-02')).toBe(0);
  });

  it('adds working days, skipping days off', () => {
    expect(addWorkingDays(calendar, '2026-03-06', 0)).toBe('2026-03-06');
    expect(addWorkingDays(calendar, '2026-03-06', 1)).toBe('2026-03-09');
    expect(addWorkingDays(calendar, '2026-03-10', 1)).toBe('2026-03-12');
    expect(() => addWorkingDays(calendar, '2026-03-06', -1)).toThrow(/negative/u);
  });

  it('refuses a calendar with no working weekday, a bad weekday or a bad holiday', () => {
    expect(() =>
      createCalendar({ nonWorkingWeekdays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }),
    ).toThrow(/working weekday/u);
    expect(() => createCalendar({ nonWorkingWeekdays: [7], holidays: [] })).toThrow(/between/u);
    expect(() => createCalendar({ nonWorkingWeekdays: [], holidays: ['2026-02-30'] })).toThrow(
      /calendar date/u,
    );
  });
});

import { describe, expect, it } from 'vitest';
import { civilDate } from './civil-date.js';
import { WorkingCalendar } from './working-calendar.js';

const d = civilDate;

describe('a clock that starts on a non-working day (spec 01 section 6.6 step 1)', () => {
  const weekend = new WorkingCalendar({ weekendDays: [6, 7], holidays: [] });
  const saturday = new Date('2026-12-12T06:00:00.000Z'); // 10:00 in Dubai
  const sunday = new Date('2026-12-13T06:00:00.000Z');

  it.each([
    ['Saturday', saturday],
    ['Sunday', sunday],
  ])('starts on Monday, so one working day from %s is Tuesday', (_day, start) => {
    expect(weekend.addWorkingDaysToInstant(start, 1).toISOString()).toBe(
      '2026-12-15T06:00:00.000Z',
    );
  });

  it('starts after a holiday that follows the weekend', () => {
    const withHoliday = new WorkingCalendar({ weekendDays: [6, 7], holidays: ['2026-12-14'] });
    expect(withHoliday.addWorkingDaysToInstant(saturday, 1).toISOString()).toBe(
      '2026-12-16T06:00:00.000Z',
    );
  });

  it('counts elapsed days from the same start, so pause and resume agree with the due date', () => {
    const due = weekend.addWorkingDaysToInstant(saturday, 3);
    expect(weekend.workingDaysBetweenInstants(saturday, due)).toBe(3);
    expect(weekend.workingDaysBetweenInstants(saturday, sunday)).toBe(0);
  });
});

describe('unconfirmed holiday dates', () => {
  const calendar = new WorkingCalendar({
    weekendDays: [6, 7],
    holidays: ['2026-12-02', '2026-12-03'],
    unconfirmedHolidays: ['2026-12-03'],
  });

  it('still counts them as holidays, and says which they are', () => {
    expect(calendar.isWorkingDay(civilDate('2026-12-03'))).toBe(false);
    expect(calendar.isUnconfirmedHoliday(civilDate('2026-12-03'))).toBe(true);
    expect(calendar.isUnconfirmedHoliday(civilDate('2026-12-02'))).toBe(false);
    expect(calendar.isUnconfirmedHoliday(civilDate('2026-12-04'))).toBe(false);
  });
});

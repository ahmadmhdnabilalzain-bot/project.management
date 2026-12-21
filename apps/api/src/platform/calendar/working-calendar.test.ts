import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { civilDate, type IsoWeekday } from './civil-date.js';
import {
  type CalendarRules,
  defaultWorkingCalendar,
  InvalidCalendarRulesError,
  MAX_WORKING_DAY_OFFSET,
  WorkingCalendar,
} from './working-calendar.js';

const d = civilDate;
// Week of 2026-12-07: Mon 7, Tue 8, Wed 9, Thu 10, Fri 11, Sat 12, Sun 13, Mon 14.
const saturdaySunday: CalendarRules = { weekendDays: [6, 7], holidays: [] };

describe('isWorkingDay', () => {
  const calendar = new WorkingCalendar({ ...saturdaySunday, holidays: ['2026-12-09'] });

  it('is false on the weekend, false on a holiday, true otherwise', () => {
    expect(calendar.isWorkingDay(d('2026-12-07'))).toBe(true); // Monday
    expect(calendar.isWorkingDay(d('2026-12-09'))).toBe(false); // holiday on a Wednesday
    expect(calendar.isWorkingDay(d('2026-12-12'))).toBe(false); // Saturday
    expect(calendar.isWorkingDay(d('2026-12-13'))).toBe(false); // Sunday
  });

  it('defaults to a Saturday and Sunday weekend with no holidays', () => {
    const fallback = defaultWorkingCalendar();
    expect(fallback.isWorkingDay(d('2026-12-11'))).toBe(true); // Friday
    expect(fallback.isWorkingDay(d('2026-12-12'))).toBe(false);
    expect(fallback.isWorkingDay(d('2026-12-02'))).toBe(true); // no holiday data, so working
  });

  it('follows a tenant that changed its weekend (Friday and Saturday)', () => {
    const calendar2 = new WorkingCalendar({ weekendDays: [5, 6], holidays: [] });
    expect(calendar2.isWorkingDay(d('2026-12-11'))).toBe(false); // Friday
    expect(calendar2.isWorkingDay(d('2026-12-13'))).toBe(true); // Sunday
  });

  it('supports a six-day week (Sunday only) and a seven-day site (no weekend)', () => {
    expect(
      new WorkingCalendar({ weekendDays: [7], holidays: [] }).isWorkingDay(d('2026-12-12')),
    ).toBe(true);
    expect(
      new WorkingCalendar({ weekendDays: [], holidays: [] }).isWorkingDay(d('2026-12-13')),
    ).toBe(true);
  });
});

describe('construction rules', () => {
  it('refuses a week with no working day', () => {
    expect(() => new WorkingCalendar({ weekendDays: [1, 2, 3, 4, 5, 6, 7], holidays: [] })).toThrow(
      InvalidCalendarRulesError,
    );
  });

  it('refuses a weekday outside 1 to 7', () => {
    expect(() => new WorkingCalendar({ weekendDays: [0 as IsoWeekday], holidays: [] })).toThrow(
      InvalidCalendarRulesError,
    );
    expect(() => new WorkingCalendar({ weekendDays: [8 as IsoWeekday], holidays: [] })).toThrow(
      InvalidCalendarRulesError,
    );
  });

  it('refuses a holiday that is not a real date', () => {
    expect(() => new WorkingCalendar({ ...saturdaySunday, holidays: ['2026-02-30'] })).toThrow();
  });

  it('accepts duplicate weekend days and duplicate holidays', () => {
    const calendar = new WorkingCalendar({
      weekendDays: [6, 6, 7],
      holidays: ['2026-12-09', '2026-12-09'],
    });
    expect(calendar.isWorkingDay(d('2026-12-09'))).toBe(false);
  });
});

describe('addWorkingDays', () => {
  const calendar = new WorkingCalendar(saturdaySunday);

  it('counts forward from a weekday, skipping the weekend', () => {
    expect(calendar.addWorkingDays(d('2026-12-10'), 1)).toBe('2026-12-11'); // Thu +1 = Fri
    expect(calendar.addWorkingDays(d('2026-12-10'), 2)).toBe('2026-12-14'); // Thu +2 = Mon
    expect(calendar.addWorkingDays(d('2026-12-07'), 5)).toBe('2026-12-14'); // Mon +5 = next Mon
  });

  it('counts from a weekend day to the n-th working day after it', () => {
    expect(calendar.addWorkingDays(d('2026-12-12'), 1)).toBe('2026-12-14'); // Sat +1 = Mon
    expect(calendar.addWorkingDays(d('2026-12-13'), 2)).toBe('2026-12-15'); // Sun +2 = Tue
  });

  it('returns the date itself for zero, even on a weekend', () => {
    expect(calendar.addWorkingDays(d('2026-12-12'), 0)).toBe('2026-12-12');
    expect(calendar.addWorkingDays(d('2026-12-09'), 0)).toBe('2026-12-09');
  });

  it('counts backward for a negative offset', () => {
    expect(calendar.addWorkingDays(d('2026-12-14'), -1)).toBe('2026-12-11'); // Mon -1 = Fri
    expect(calendar.addWorkingDays(d('2026-12-14'), -5)).toBe('2026-12-07');
    expect(calendar.addWorkingDays(d('2026-12-13'), -1)).toBe('2026-12-11'); // Sun -1 = Fri
  });

  it('skips a holiday in the middle of the walk', () => {
    const withHoliday = new WorkingCalendar({ ...saturdaySunday, holidays: ['2026-12-09'] });
    expect(withHoliday.addWorkingDays(d('2026-12-08'), 1)).toBe('2026-12-10'); // Tue +1 skips Wed
    expect(withHoliday.addWorkingDays(d('2026-12-10'), -1)).toBe('2026-12-08'); // Thu -1 skips Wed
  });

  it('skips consecutive holidays (National Day, 2 and 3 December 2026, a Wednesday and Thursday)', () => {
    const national = new WorkingCalendar({
      ...saturdaySunday,
      holidays: ['2026-12-02', '2026-12-03'],
    });
    // Tue 1 Dec +1 = Fri 4 Dec; Tue +2 = Mon 7 Dec.
    expect(national.addWorkingDays(d('2026-12-01'), 1)).toBe('2026-12-04');
    expect(national.addWorkingDays(d('2026-12-01'), 2)).toBe('2026-12-07');
    expect(national.addWorkingDays(d('2026-12-04'), -1)).toBe('2026-12-01');
  });

  it('a holiday on a weekend changes nothing (it is not moved to the next day)', () => {
    const weekendHoliday = new WorkingCalendar({ ...saturdaySunday, holidays: ['2026-12-12'] });
    expect(weekendHoliday.addWorkingDays(d('2026-12-11'), 1)).toBe('2026-12-14');
    expect(weekendHoliday.workingDaysBetween(d('2026-12-11'), d('2026-12-14'))).toBe(1);
  });

  it('skips a long holiday block (the spec 01 AC-10 vector: Tuesday to Friday off)', () => {
    const block = new WorkingCalendar({
      weekendDays: [6, 7],
      holidays: ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'],
    });
    // Monday 7 Dec +1 = Monday 14 Dec (the first working day after the block).
    expect(block.addWorkingDays(d('2026-12-07'), 1)).toBe('2026-12-14');
    expect(block.addWorkingDays(d('2026-12-07'), 2)).toBe('2026-12-15');
  });

  it('works across a year end', () => {
    const newYear = new WorkingCalendar({ ...saturdaySunday, holidays: ['2027-01-01'] });
    // Thu 31 Dec 2026 +1: Fri 1 Jan is a holiday, Sat and Sun are the weekend, so Mon 4 Jan.
    expect(newYear.addWorkingDays(d('2026-12-31'), 1)).toBe('2027-01-04');
  });

  it('follows a tenant weekend of Friday and Saturday', () => {
    const gulf = new WorkingCalendar({ weekendDays: [5, 6], holidays: [] });
    expect(gulf.addWorkingDays(d('2026-12-10'), 1)).toBe('2026-12-13'); // Thu +1 = Sun
  });

  it('rejects a fractional, non-finite or enormous offset', () => {
    expect(() => calendar.addWorkingDays(d('2026-12-07'), 1.5)).toThrow(RangeError);
    expect(() => calendar.addWorkingDays(d('2026-12-07'), Number.NaN)).toThrow(RangeError);
    expect(() => calendar.addWorkingDays(d('2026-12-07'), Number.POSITIVE_INFINITY)).toThrow(
      RangeError,
    );
    expect(() => calendar.addWorkingDays(d('2026-12-07'), MAX_WORKING_DAY_OFFSET + 1)).toThrow(
      RangeError,
    );
  });

  it('accepts the largest allowed offset', () => {
    expect(() => calendar.addWorkingDays(d('2026-12-07'), MAX_WORKING_DAY_OFFSET)).not.toThrow();
  });
});

describe('workingDaysBetween', () => {
  const calendar = new WorkingCalendar({ ...saturdaySunday, holidays: ['2026-12-09'] });

  it('counts the half-open range (from, to] forward', () => {
    expect(calendar.workingDaysBetween(d('2026-12-07'), d('2026-12-07'))).toBe(0);
    expect(calendar.workingDaysBetween(d('2026-12-07'), d('2026-12-08'))).toBe(1);
    expect(calendar.workingDaysBetween(d('2026-12-07'), d('2026-12-10'))).toBe(2); // Wed is a holiday
    expect(calendar.workingDaysBetween(d('2026-12-07'), d('2026-12-14'))).toBe(4);
  });

  it('counts the half-open range [to, from) backward, as a negative', () => {
    expect(calendar.workingDaysBetween(d('2026-12-14'), d('2026-12-07'))).toBe(-4);
    expect(calendar.workingDaysBetween(d('2026-12-08'), d('2026-12-07'))).toBe(-1);
  });

  it('is zero between two weekend days', () => {
    expect(calendar.workingDaysBetween(d('2026-12-12'), d('2026-12-13'))).toBe(0);
  });
});

describe('round trips (property tests)', () => {
  const dates = fc
    .date({ min: new Date('2024-01-01'), max: new Date('2032-12-31'), noInvalidDate: true })
    .map((date) => civilDate(date.toISOString().slice(0, 10)));
  const weekends = fc
    .uniqueArray(fc.constantFrom<IsoWeekday>(1, 2, 3, 4, 5, 6, 7), { maxLength: 6 })
    .map((days) => days);
  const holidayLists = fc.array(dates, { maxLength: 40 });
  const calendars = fc
    .tuple(weekends, holidayLists)
    .map(([weekendDays, holidays]) => new WorkingCalendar({ weekendDays, holidays }));

  it('workingDaysBetween(d, addWorkingDays(d, n)) === n for every date, offset and calendar', () => {
    fc.assert(
      fc.property(
        calendars,
        dates,
        fc.integer({ min: -400, max: 400 }),
        (calendar, date, offset) => {
          return (
            calendar.workingDaysBetween(date, calendar.addWorkingDays(date, offset)) === offset
          );
        },
      ),
      { numRuns: 300 },
    );
  });

  it('addWorkingDays(d, workingDaysBetween(d, t)) lands on t when t is a working day', () => {
    fc.assert(
      fc.property(calendars, dates, dates, (calendar, from, to) => {
        fc.pre(calendar.isWorkingDay(to));
        return calendar.addWorkingDays(from, calendar.workingDaysBetween(from, to)) === to;
      }),
      { numRuns: 300 },
    );
  });

  it('a positive offset always lands on a working day, strictly after the start', () => {
    fc.assert(
      fc.property(calendars, dates, fc.integer({ min: 1, max: 200 }), (calendar, date, offset) => {
        const result = calendar.addWorkingDays(date, offset);
        return calendar.isWorkingDay(result) && result > date;
      }),
      { numRuns: 300 },
    );
  });

  it('adding n then m working days equals adding n + m, when both steps are forward', () => {
    fc.assert(
      fc.property(
        calendars,
        dates,
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        (calendar, date, first, second) => {
          return (
            calendar.addWorkingDays(calendar.addWorkingDays(date, first), second) ===
            calendar.addWorkingDays(date, first + second)
          );
        },
      ),
      { numRuns: 300 },
    );
  });

  it('is antisymmetric on working days: between(a, b) === -between(b, a)', () => {
    fc.assert(
      fc.property(calendars, dates, dates, (calendar, from, to) => {
        fc.pre(calendar.isWorkingDay(from) && calendar.isWorkingDay(to));
        return calendar.workingDaysBetween(from, to) === -calendar.workingDaysBetween(to, from);
      }),
      { numRuns: 300 },
    );
  });
});

describe('instants and the Asia/Dubai midnight', () => {
  const calendar = new WorkingCalendar({ ...saturdaySunday, holidays: ['2026-12-09'] });

  it('counts from the Dubai date, not the UTC date', () => {
    // 2026-12-10 21:00Z is Fri 2026-12-11 01:00 in Dubai: a Friday, so +1 working day is Monday.
    const result = calendar.addWorkingDaysToInstant(new Date('2026-12-10T21:00:00.000Z'), 1);
    expect(result.toISOString()).toBe('2026-12-13T21:00:00.000Z');
    // Dubai view of the result: Mon 2026-12-14 01:00.
  });

  it('keeps the Dubai time of day when it moves', () => {
    // Mon 2026-12-07 10:00 Dubai (06:00Z) +2 working days: Tue 8 and Wed 9 is a holiday, so Thu 10.
    const result = calendar.addWorkingDaysToInstant(new Date('2026-12-07T06:00:00.000Z'), 2);
    expect(result.toISOString()).toBe('2026-12-10T06:00:00.000Z');
  });

  it('treats 23:59 and 00:00 in Dubai as different days', () => {
    const lastMinute = new Date('2026-12-10T19:59:00.000Z'); // Thu 23:59 Dubai
    const firstMinute = new Date('2026-12-10T20:00:00.000Z'); // Fri 00:00 Dubai
    expect(calendar.addWorkingDaysToInstant(lastMinute, 1).toISOString()).toBe(
      '2026-12-11T19:59:00.000Z',
    );
    expect(calendar.addWorkingDaysToInstant(firstMinute, 1).toISOString()).toBe(
      '2026-12-13T20:00:00.000Z',
    );
  });

  it('reads a weekend in Dubai even when UTC is still the weekday', () => {
    // Fri 2026-12-11 20:00Z is Sat 2026-12-12 00:00 in Dubai.
    expect(calendar.isWorkingInstant(new Date('2026-12-11T19:59:59.999Z'))).toBe(true);
    expect(calendar.isWorkingInstant(new Date('2026-12-11T20:00:00.000Z'))).toBe(false);
  });

  it('counts working days between instants by Dubai date', () => {
    expect(
      calendar.workingDaysBetweenInstants(
        new Date('2026-12-06T20:00:00.000Z'), // Mon 7 Dec 00:00 Dubai
        new Date('2026-12-13T19:00:00.000Z'), // Sun 13 Dec 23:00 Dubai
      ),
    ).toBe(3); // Tue 8, Thu 10 and Fri 11: Wed 9 is a holiday, 12 and 13 are the weekend
  });
});

describe('a sparse week', () => {
  it('still terminates and counts correctly when only one weekday works', () => {
    const mondaysOnly = new WorkingCalendar({
      weekendDays: [2, 3, 4, 5, 6, 7],
      holidays: ['2026-12-14'],
    });
    // Mon 7 Dec +1 skips the holiday Monday 14 Dec and lands on Mon 21 Dec.
    expect(mondaysOnly.addWorkingDays(d('2026-12-07'), 1)).toBe('2026-12-21');
    expect(mondaysOnly.addWorkingDays(d('2026-12-07'), 3)).toBe('2027-01-04');
    expect(mondaysOnly.addWorkingDays(d('2027-01-04'), -3)).toBe('2026-12-07');
  });
});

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

import { describe, expect, it } from 'vitest';
import { civilDate } from './civil-date.js';
import { defaultWorkingCalendar, workingDaysBefore } from './working-calendar.js';

describe('workingDaysBefore', () => {
  // 2099-03-16 is a Monday; the default weekend is Saturday and Sunday.
  it.each([
    ['2099-03-16', 0, '2099-03-16'],
    ['2099-03-15', 0, '2099-03-13'],
    ['2099-03-16', 1, '2099-03-13'],
    ['2099-03-16', 5, '2099-03-09'],
    ['2099-03-15', 1, '2099-03-13'],
  ])('%s less %i working days is %s', (date, days, expected) => {
    expect(workingDaysBefore(defaultWorkingCalendar(), civilDate(date), days)).toBe(expected);
  });
});

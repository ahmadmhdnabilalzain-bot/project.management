import { describe, expect, it } from 'vitest';
import { civilDate, WorkingCalendar } from '../../platform/calendar/index.js';
import { briefPeriodFrom, nextBriefRun } from './brief-week.js';

const calendar = (holidays: readonly string[] = []) =>
  new WorkingCalendar({ weekendDays: [6, 7], holidays: holidays.map((day) => civilDate(day)) });

const next = (after: string, holidays: readonly string[] = []) =>
  nextBriefRun(new Date(after), calendar(holidays)).toISOString();

describe('the week of the owner brief', () => {
  it('runs on Monday at 07:00 in Dubai, which is 03:00 UTC', () => {
    expect(next('2027-01-01T12:00:00Z')).toBe('2027-01-04T03:00:00.000Z');
  });

  it('is the following Monday from the instant of a run', () => {
    expect(next('2027-01-04T02:59:59Z')).toBe('2027-01-04T03:00:00.000Z');
    expect(next('2027-01-04T03:00:00Z')).toBe('2027-01-11T03:00:00.000Z');
  });

  it('moves to the next working day when the Monday is a holiday', () => {
    expect(next('2027-01-01T12:00:00Z', ['2027-01-04'])).toBe('2027-01-05T03:00:00.000Z');
  });

  it('still runs a moved brief after its Monday has passed', () => {
    expect(next('2027-01-04T12:00:00Z', ['2027-01-04'])).toBe('2027-01-05T03:00:00.000Z');
  });

  it('does not lose a run that a long holiday carried into the next week', () => {
    const closed = ['04', '05', '06', '07', '08', '11'].map((day) => `2027-01-${day}`);

    // Both Mondays are closed, so the two runs share the first working day.
    expect(next('2027-01-11T12:00:00Z', closed)).toBe('2027-01-12T03:00:00.000Z');
  });

  it('covers from the Monday of the week before, by the date in Dubai', () => {
    expect(briefPeriodFrom(new Date('2027-01-04T03:00:00Z'))).toBe('2026-12-28');
    // Sunday 21:00 UTC is already Monday in Dubai.
    expect(briefPeriodFrom(new Date('2027-01-03T21:00:00Z'))).toBe('2026-12-28');
    expect(briefPeriodFrom(new Date('2027-01-03T19:00:00Z'))).toBe('2026-12-21');
  });
});

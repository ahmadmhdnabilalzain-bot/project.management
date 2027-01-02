import { describe, expect, it } from 'vitest';
import {
  closeMonth,
  firstOpenMonth,
  isYearEnd,
  lastDayOf,
  monthOf,
  nextMonth,
  openCalendar,
  postingMonth,
  reopenMonth,
} from './periods.js';

const calendar = openCalendar('2026-11');

describe('months', () => {
  it('follow each other across a year', () => {
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2027-01')).toBe('2027-02');
    expect(lastDayOf('2028-02')).toBe('2028-02-29');
    expect(lastDayOf('2026-12')).toBe('2026-12-31');
  });

  it.each(['2026-02-30', '2026-13-01', '2026-1-01', 'yesterday'])('refuses the date %s', (date) => {
    expect(() => monthOf(date)).toThrow('DATE_INVALID');
  });

  it.each(['2026-00', '2026-13', '26-01'])('refuses the month %s', (month) => {
    expect(() => openCalendar(month)).toThrow('MONTH_INVALID');
  });

  it('end the financial year before its first month', () => {
    expect(isYearEnd(calendar, '2026-12')).toBe(true);
    expect(isYearEnd(calendar, '2026-11')).toBe(false);
    expect(isYearEnd(openCalendar('2026-01', 4), '2027-03')).toBe(true);
    expect(() => openCalendar('2026-01', 13)).toThrow('MONTH_INVALID');
  });
});

describe('closing', () => {
  it('goes in order, so that no gap can exist', () => {
    expect(() => closeMonth(calendar, '2026-12')).toThrow('NOT_THE_NEXT_MONTH');
    const closed = closeMonth(closeMonth(calendar, '2026-11'), '2026-12');
    expect(firstOpenMonth(closed)).toBe('2027-01');
    expect(() => closeMonth(closed, '2026-11')).toThrow('NOT_THE_NEXT_MONTH');
  });

  it('sends a document of a closed month into the first open one, marked late', () => {
    const closed = closeMonth(calendar, '2026-11');
    expect(postingMonth(closed, '2026-11-30')).toEqual({ month: '2026-12', late: true });
    expect(postingMonth(closed, '2026-12-01')).toEqual({ month: '2026-12', late: false });
    expect(postingMonth(closed, '2027-03-05')).toEqual({ month: '2027-03', late: false });
    expect(() => postingMonth(closed, '2026-10-31')).toThrow('BEFORE_THE_BOOKS');
  });

  it('reopens only the last closed month, with a reason', () => {
    const closed = closeMonth(closeMonth(calendar, '2026-11'), '2026-12');
    expect(() => reopenMonth(closed, '2026-11', 'late invoice')).toThrow('NOT_THE_LAST_CLOSED');
    expect(() => reopenMonth(closed, '2026-12', '  ')).toThrow('REASON_REQUIRED');
    const reopened = reopenMonth(closed, '2026-12', 'late invoice');
    expect(firstOpenMonth(reopened)).toBe('2026-12');
    expect(firstOpenMonth(reopenMonth(reopened, '2026-11', 'and this'))).toBe('2026-11');
    expect(() => reopenMonth(calendar, '2026-11', 'x')).toThrow('NOT_THE_LAST_CLOSED');
  });
});

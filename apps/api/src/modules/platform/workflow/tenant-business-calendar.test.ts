import { describe, expect, it } from 'vitest';
import {
  CalendarService,
  defaultWorkingCalendar,
  InMemoryCalendarSettings,
  WorkingCalendar,
} from '../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { tenantBusinessCalendar, tenantCalendarSource } from './tenant-business-calendar.js';

/** Thursday 3 June 2027, 09:00 in Dubai. */
const THURSDAY = new Date('2027-06-03T05:00:00Z');
const SUNDAY_AND_SATURDAY_OFF = tenantBusinessCalendar(defaultWorkingCalendar());

describe('the business calendar the engine reads', () => {
  it.each([
    ['working_days', 2, '2027-06-07T05:00:00Z'],
    ['calendar_days', 2, '2027-06-05T05:00:00Z'],
    ['hours', 30, '2027-06-04T11:00:00Z'],
  ] as const)('adds %s', (unit, amount, expected) => {
    expect(SUNDAY_AND_SATURDAY_OFF.addBusinessTime(THURSDAY, { unit, amount })).toEqual(
      new Date(expected),
    );
  });

  it('sets a due date past the days off, and leaves a reminder at the midnight they begin', () => {
    // 36 working hours after Thursday noon in Dubai is the midnight that starts the weekend.
    const noon = new Date('2026-12-10T08:00:00Z');
    const left = 36 * 3_600_000;

    expect(SUNDAY_AND_SATURDAY_OFF.addBusinessMs(noon, left, 'working_days')).toEqual(
      new Date('2026-12-11T20:00:00Z'),
    );
    expect(SUNDAY_AND_SATURDAY_OFF.dueAfterBusinessMs(noon, left, 'working_days')).toEqual(
      new Date('2026-12-13T20:00:00Z'),
    );
  });

  it('counts no working day on a holiday', () => {
    const calendar = tenantBusinessCalendar(
      new WorkingCalendar({ weekendDays: [6, 7], holidays: ['2027-06-07'] }),
    );

    expect(calendar.addBusinessTime(THURSDAY, { unit: 'working_days', amount: 2 })).toEqual(
      new Date('2027-06-08T05:00:00Z'),
    );
  });

  it('reads the calendar of the transaction it is asked for', async () => {
    const source = tenantCalendarSource(new CalendarService(new InMemoryCalendarSettings()));

    const calendar = await source.forTransaction(undefined as unknown as TenantTransaction);

    expect(calendar.addBusinessTime(THURSDAY, { unit: 'working_days', amount: 1 })).toEqual(
      new Date('2027-06-04T05:00:00Z'),
    );
  });
});

describe('business time for a clock that stops', () => {
  // Thursday 10:00 in Dubai to the Monday after it, 10:00: a weekend lies between.
  const thursday = new Date('2026-12-10T06:00:00Z');
  const monday = new Date('2026-12-14T06:00:00Z');
  const calendar = tenantBusinessCalendar(defaultWorkingCalendar());

  it('counts working days only for working_days, and every hour otherwise', () => {
    expect(calendar.businessTimeBetween(thursday, monday, 'working_days')).toBe(48 * 3_600_000);
    expect(calendar.businessTimeBetween(thursday, monday, 'hours')).toBe(96 * 3_600_000);
    expect(calendar.businessTimeBetween(monday, thursday, 'working_days')).toBe(0);
  });

  it('gives back on resuming exactly what was left', () => {
    const left = calendar.businessTimeBetween(thursday, monday, 'working_days');
    // Resumed on a Saturday, the two days run on Monday and Tuesday.
    const saturday = new Date('2026-12-19T09:00:00Z');
    const due = calendar.addBusinessMs(saturday, left, 'working_days');

    expect(due).toEqual(new Date('2026-12-22T20:00:00Z'));
    expect(calendar.businessTimeBetween(saturday, due, 'working_days')).toBe(left);
  });
});

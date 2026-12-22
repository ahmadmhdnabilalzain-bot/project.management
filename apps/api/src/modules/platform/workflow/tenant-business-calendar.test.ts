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

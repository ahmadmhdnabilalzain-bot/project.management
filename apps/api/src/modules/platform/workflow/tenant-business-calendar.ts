import {
  addDubaiDays,
  dubaiDateOf,
  workingDayFrom,
  type CalendarService,
  type WorkingCalendar,
} from '../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { BusinessCalendar } from './domain/calendar.js';

const MS_PER_HOUR = 3_600_000;

/** Where the engine gets the calendar for one command: the data can differ between tenants and days. */
export interface BusinessCalendarSource {
  forTransaction(tx: TenantTransaction): Promise<BusinessCalendar>;
}

/**
 * The tenant's working-day calendar as the engine reads it. `hours` are clock hours: the tenant
 * calendar holds working days and holidays, not working hours.
 */
export function tenantBusinessCalendar(calendar: WorkingCalendar): BusinessCalendar {
  return {
    endOfWorkingDayFrom(moment) {
      // The UAE keeps no daylight saving, so the offset is fixed.
      return new Date(`${workingDayFrom(calendar, dubaiDateOf(moment))}T23:59:59+04:00`);
    },
    businessTimeBetween(from, to, unit) {
      return unit === 'working_days'
        ? calendar.workingMsBetween(from, to)
        : Math.max(0, to.getTime() - from.getTime());
    },
    addBusinessMs(start, ms, unit) {
      return unit === 'working_days'
        ? calendar.addWorkingMs(start, ms)
        : new Date(start.getTime() + ms);
    },
    dueAfterBusinessMs(start, ms, unit) {
      return unit === 'working_days'
        ? calendar.addWorkingMsToDeadline(start, ms)
        : new Date(start.getTime() + ms);
    },
    addBusinessTime(start, { unit, amount }) {
      switch (unit) {
        case 'working_days':
          return calendar.addWorkingDaysToInstant(start, amount);
        case 'calendar_days':
          return addDubaiDays(start, amount);
        case 'hours':
          return new Date(start.getTime() + amount * MS_PER_HOUR);
      }
    },
  };
}

export const tenantCalendarSource = (calendars: CalendarService): BusinessCalendarSource => ({
  forTransaction: async (tx) => tenantBusinessCalendar(await calendars.forTenant(tx)),
});

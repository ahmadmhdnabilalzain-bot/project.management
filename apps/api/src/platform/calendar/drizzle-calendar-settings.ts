import { asc } from 'drizzle-orm';
import { tenantCalendar, tenantCalendarHoliday } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { IsoWeekday } from './civil-date.js';
import type { CalendarSettingsPort } from './calendar-settings.port.js';
import {
  type CalendarRules,
  DEFAULT_WEEKEND,
  InvalidCalendarRulesError,
} from './working-calendar.js';

const isIsoWeekday = (value: number): value is IsoWeekday =>
  Number.isInteger(value) && value >= 1 && value <= 7;

/**
 * Reads the two TEN tables through the caller's tenant transaction. Row-level security supplies
 * the tenant filter. The database CHECKs already keep the weekend in 1 to 7, so a value outside
 * it means the schema and this code disagree: it fails loudly (`InvalidCalendarRulesError`),
 * and never falls back to the default, because a silent default would shift SLA due dates.
 */
export class DrizzleCalendarSettings implements CalendarSettingsPort {
  async read(transaction: TenantTransaction): Promise<CalendarRules> {
    const [settings] = await transaction
      .select({ weekendDays: tenantCalendar.weekendDays })
      .from(tenantCalendar)
      .limit(1);
    const holidays = await transaction
      .select({
        date: tenantCalendarHoliday.holidayDate,
        announced: tenantCalendarHoliday.announced,
      })
      .from(tenantCalendarHoliday)
      .orderBy(asc(tenantCalendarHoliday.holidayDate));

    const stored = settings?.weekendDays;
    if (stored !== undefined && !stored.every(isIsoWeekday)) {
      throw new InvalidCalendarRulesError('The stored weekend holds a value outside 1 to 7.');
    }
    return {
      weekendDays: stored === undefined ? DEFAULT_WEEKEND : stored.filter(isIsoWeekday),
      holidays: holidays.map((holiday) => holiday.date),
      unconfirmedHolidays: holidays
        .filter((holiday) => !holiday.announced)
        .map((holiday) => holiday.date),
    };
  }
}

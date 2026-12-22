import { sql } from 'drizzle-orm';
import { tenantCalendar, tenantCalendarHoliday } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { civilDate, type IsoWeekday } from './civil-date.js';
import { DEFAULT_WEEKEND } from './working-calendar.js';

export interface CalendarSeedHoliday {
  /** A civil date in Asia/Dubai, `YYYY-MM-DD`. */
  readonly date: string;
  readonly label: string;
  /** True only when an authority announcement of this date was checked. Defaults to false. */
  readonly announced?: boolean;
}

export interface CalendarSeedSettings {
  readonly weekendDays: readonly IsoWeekday[];
  readonly holidays: readonly CalendarSeedHoliday[];
}

/**
 * The demo tenant's calendar: the default weekend and explicit holiday dates. Only dates fixed by
 * law are listed (National Day on 2 and 3 December, New Year on 1 January). Lunar holidays
 * (Eid, Hijri New Year, the Prophet's Birthday) are deliberately absent: they are announced
 * late and an admin enters them when announced (spec 01 section 6.6, AC-32), and the demo story
 * "a holiday is announced" does exactly that. No official announcement was checked for these
 * dates, so all are stored as unconfirmed. Synthetic demo data, not a statutory announcement.
 */
export const DEMO_CALENDAR_SETTINGS: CalendarSeedSettings = {
  weekendDays: DEFAULT_WEEKEND,
  holidays: [
    { date: '2026-12-02', label: 'National Day' },
    { date: '2026-12-03', label: 'National Day' },
    { date: '2027-01-01', label: 'New Year' },
  ],
};

/**
 * Writes a tenant's calendar. Idempotent: running it twice leaves one weekend row and one row per
 * holiday date (an existing date keeps its place and takes the new label). It never deletes,
 * so it cannot remove a holiday an admin entered. The demo seed contributor calls it inside the
 * demo tenant's transaction (`withTenant`).
 */
export async function seedTenantCalendar(
  transaction: TenantTransaction,
  tenantId: string,
  settings: CalendarSeedSettings,
): Promise<void> {
  const holidays = settings.holidays.map((holiday) => ({
    tenantId,
    holidayDate: civilDate(holiday.date),
    label: holiday.label,
    announced: holiday.announced ?? false,
  }));
  await transaction
    .insert(tenantCalendar)
    .values({ tenantId, weekendDays: [...settings.weekendDays] })
    .onConflictDoUpdate({
      target: tenantCalendar.tenantId,
      set: {
        weekendDays: [...settings.weekendDays],
        updatedAt: sql`now()`,
        rowVersion: sql`${tenantCalendar.rowVersion} + 1`,
      },
    });
  if (holidays.length > 0) {
    await transaction
      .insert(tenantCalendarHoliday)
      .values(holidays)
      .onConflictDoUpdate({
        target: [tenantCalendarHoliday.tenantId, tenantCalendarHoliday.holidayDate],
        set: {
          label: sql`excluded.label`,
          // A recorded announcement is never taken back by seeding again.
          announced: sql`${tenantCalendarHoliday.announced} or excluded.announced`,
          updatedAt: sql`now()`,
        },
      });
  }
}

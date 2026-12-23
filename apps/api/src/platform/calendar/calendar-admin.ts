/**
 * The write side of the tenant calendar (spec 01 section 6.6, AC-32): the weekend and the public
 * holidays, as an operator enters them. Each change is one row of the audit chain, in the caller's
 * transaction, and a change that changes nothing writes nothing.
 */
import { asc, eq, sql } from 'drizzle-orm';
import type { AuditWriter } from '../audit/audit-writer.js';
import { tenantCalendar, tenantCalendarHoliday } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { IsoWeekday } from './civil-date.js';
import { DEFAULT_WEEKEND } from './working-calendar.js';

export type CalendarChange =
  | { readonly kind: 'set-weekend'; readonly days: readonly IsoWeekday[] }
  | {
      readonly kind: 'add-holiday';
      readonly date: string;
      readonly nameEn: string;
      readonly nameAr: string;
      readonly announced: boolean;
    }
  | { readonly kind: 'remove-holiday'; readonly date: string };

export interface Holiday {
  readonly date: string;
  readonly nameEn: string | null;
  readonly nameAr: string | null;
  readonly announced: boolean;
}

export interface CalendarEntries {
  readonly weekendDays: readonly number[];
  readonly holidays: readonly Holiday[];
}

/** A date to remove that no holiday has: most likely a typing mistake, so it is not ignored. */
export class HolidayNotFoundError extends Error {
  constructor(date: string) {
    super(`No holiday is entered for ${date}.`);
    this.name = 'HolidayNotFoundError';
  }
}

export async function readCalendar(tx: TenantTransaction): Promise<CalendarEntries> {
  const [settings] = await tx
    .select({ weekendDays: tenantCalendar.weekendDays })
    .from(tenantCalendar)
    .limit(1);
  const holidays = await tx
    .select({
      date: tenantCalendarHoliday.holidayDate,
      nameEn: tenantCalendarHoliday.label,
      nameAr: tenantCalendarHoliday.labelAr,
      announced: tenantCalendarHoliday.announced,
    })
    .from(tenantCalendarHoliday)
    .orderBy(asc(tenantCalendarHoliday.holidayDate));
  return { weekendDays: settings?.weekendDays ?? DEFAULT_WEEKEND, holidays };
}

/** One change and what it replaces, or undefined when the calendar already says it. */
export interface PlannedChange {
  readonly action: string;
  readonly before: unknown;
  readonly after: unknown;
}

export function planChange(
  entries: CalendarEntries,
  change: CalendarChange,
): PlannedChange | undefined {
  if (change.kind === 'set-weekend') {
    const before = [...entries.weekendDays].sort((a, b) => a - b);
    const after = [...change.days].sort((a, b) => a - b);
    if (before.join() === after.join()) return undefined;
    return { action: 'calendar.weekend_changed', before, after };
  }
  const before = entries.holidays.find((holiday) => holiday.date === change.date);
  if (change.kind === 'remove-holiday') {
    if (before === undefined) throw new HolidayNotFoundError(change.date);
    return { action: 'calendar.holiday_removed', before, after: undefined };
  }
  const after: Holiday = {
    date: change.date,
    nameEn: change.nameEn,
    nameAr: change.nameAr,
    // A recorded announcement is not taken back by entering the date again: remove it first.
    announced: change.announced || (before?.announced ?? false),
  };
  if (before === undefined) return { action: 'calendar.holiday_added', before, after };
  const same =
    before.nameEn === after.nameEn &&
    before.nameAr === after.nameAr &&
    before.announced === after.announced;
  return same ? undefined : { action: 'calendar.holiday_changed', before, after };
}

/** Writes one change and its audit entry. Returns undefined when there was nothing to change. */
export async function applyChange(
  tx: TenantTransaction,
  audit: Pick<AuditWriter, 'record'>,
  tenantId: string,
  change: CalendarChange,
): Promise<PlannedChange | undefined> {
  const planned = planChange(await readCalendar(tx), change);
  if (planned === undefined) return undefined;
  await write(tx, tenantId, change, planned);
  await audit.record(tx, {
    actorType: 'system',
    action: planned.action,
    recordType: 'tenant_calendar',
    recordId: tenantId,
    ...(planned.before === undefined ? {} : { before: planned.before }),
    ...(planned.after === undefined ? {} : { after: planned.after }),
  });
  return planned;
}

async function write(
  tx: TenantTransaction,
  tenantId: string,
  change: CalendarChange,
  planned: PlannedChange,
): Promise<void> {
  if (change.kind === 'set-weekend') {
    const weekendDays = [...change.days];
    await tx
      .insert(tenantCalendar)
      .values({ tenantId, weekendDays })
      .onConflictDoUpdate({
        target: tenantCalendar.tenantId,
        set: {
          weekendDays,
          updatedAt: sql`now()`,
          rowVersion: sql`${tenantCalendar.rowVersion} + 1`,
        },
      });
    return;
  }
  if (change.kind === 'remove-holiday') {
    await tx
      .delete(tenantCalendarHoliday)
      .where(eq(tenantCalendarHoliday.holidayDate, change.date));
    return;
  }
  const { nameEn: label, nameAr: labelAr, announced } = planned.after as Holiday;
  await tx
    .insert(tenantCalendarHoliday)
    .values({ tenantId, holidayDate: change.date, label, labelAr, announced })
    .onConflictDoUpdate({
      target: [tenantCalendarHoliday.tenantId, tenantCalendarHoliday.holidayDate],
      set: { label, labelAr, announced, updatedAt: sql`now()` },
    });
}

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';
import { tenants } from './tenants.js';

/** ISO weekday numbers, Monday = 1 to Sunday = 7. The default weekend is Saturday and Sunday. */
export const DEFAULT_WEEKEND_DAYS = [6, 7] as const;

/**
 * A tenant's weekend (spec 01 section 6.6, platform key `calendar.weekend_days`): one row per
 * tenant, and no row means the default (Saturday and Sunday). Table class TEN (ADR-0005
 * Amendment 2): tenant-wide configuration, one equality policy on `tenant_id`.
 *
 * `weekend_days` holds ISO weekday numbers. The CHECKs keep it a real weekend: only 1 to 7, and
 * at least one working day left (a week with no working day would make every date arithmetic
 * loop forever, so the database refuses it, not only the service).
 */
export const tenantCalendar = pgTable(
  'tenant_calendar',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    weekendDays: smallint('weekend_days')
      .array()
      .notNull()
      .default(sql`'{6,7}'::smallint[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Optimistic-concurrency counter, incremented by every update. */
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    check(
      'tenant_calendar_weekend_days_valid',
      sql`${table.weekendDays} <@ ARRAY[1,2,3,4,5,6,7]::smallint[] and cardinality(${table.weekendDays}) between 0 and 6`,
    ),
    check('tenant_calendar_row_version_positive', sql`${table.rowVersion} >= 1`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

/**
 * One public holiday of a tenant, as DATA (spec 01 section 6.6: UAE holidays follow the lunar
 * calendar and are announced late, so a date is entered when the authority announces it and
 * the calendar changes with no release). `holiday_date` is a civil date in Asia/Dubai, never an
 * instant. Table class TEN.
 */
export const tenantCalendarHoliday = pgTable(
  'tenant_calendar_holiday',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    holidayDate: date('holiday_date', { mode: 'string' }).notNull(),
    /** The English name for the list screen ("National Day"). Plain text, no amounts, at most 120 characters. */
    label: text('label'),
    /** The Arabic name, under the same rules. */
    labelAr: text('label_ar'),
    /** True once the authority has announced the date. Until then it is unconfirmed. */
    announced: boolean('announced').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'tenant_calendar_holiday_pk',
      columns: [table.tenantId, table.holidayDate],
    }),
    check(
      'tenant_calendar_holiday_label_length',
      sql`${table.label} is null or char_length(${table.label}) between 1 and 120`,
    ),
    check(
      'tenant_calendar_holiday_label_ar_length',
      sql`${table.labelAr} is null or char_length(${table.labelAr}) between 1 and 120`,
    ),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

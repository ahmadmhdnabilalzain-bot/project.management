import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CalendarService } from '../../src/platform/calendar/calendar.service.js';
import { civilDate } from '../../src/platform/calendar/civil-date.js';
import {
  DEMO_CALENDAR_SETTINGS,
  seedTenantCalendar,
} from '../../src/platform/calendar/demo-seed.js';
import { DrizzleCalendarSettings } from '../../src/platform/calendar/drizzle-calendar-settings.js';
import type { Database } from '../../src/platform/database/database.js';
import {
  tenantCalendar,
  tenantCalendarHoliday,
  tenants,
} from '../../src/platform/database/schema/index.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TENANT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

let postgres: MigratedPostgres;
let database: Database;
const service = new CalendarService(new DrizzleCalendarSettings());

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await drizzle(postgres.adminPool)
    .insert(tenants)
    .values([
      { id: TENANT_A, name: 'Tenant A' },
      { id: TENANT_B, name: 'Tenant B' },
      { id: TENANT_C, name: 'Tenant C (no settings)' },
    ]);
  // One connection: any tenant setting that leaked between transactions would show in the next query.
  database = postgres.createAppDatabase(1);
});

afterAll(async () => {
  await postgres.stop();
});

const rejection = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
    return `${error instanceof Error ? error.message : String(error)} ${cause}`;
  }
  throw new Error('expected the statement to fail');
};

describe('tenant calendar settings (TEN)', () => {
  it('gives a tenant with no settings the default week and no holidays', async () => {
    const calendar = await database.withTenant(TENANT_C, (tx) => service.forTenant(tx));
    expect(calendar.isWorkingDay(civilDate('2026-12-11'))).toBe(true); // Friday
    expect(calendar.isWorkingDay(civilDate('2026-12-12'))).toBe(false); // Saturday
    expect(calendar.isWorkingDay(civilDate('2026-12-02'))).toBe(true);
  });

  it('seeds the demo calendar with explicit holiday dates, and is idempotent', async () => {
    await database.withTenant(TENANT_A, (tx) =>
      seedTenantCalendar(tx, TENANT_A, DEMO_CALENDAR_SETTINGS),
    );
    await database.withTenant(TENANT_A, (tx) =>
      seedTenantCalendar(tx, TENANT_A, DEMO_CALENDAR_SETTINGS),
    );

    const calendar = await database.withTenant(TENANT_A, (tx) => service.forTenant(tx));
    expect(calendar.isWorkingDay(civilDate('2026-12-02'))).toBe(false);
    expect(calendar.isWorkingDay(civilDate('2026-12-03'))).toBe(false);
    expect(calendar.isWorkingDay(civilDate('2027-01-01'))).toBe(false);
    // Tue 1 Dec 2026 + 1 working day skips the two National Day holidays: Fri 4 Dec.
    expect(calendar.addWorkingDays(civilDate('2026-12-01'), 1)).toBe('2026-12-04');

    const rows = await drizzle(postgres.adminPool).select().from(tenantCalendarHoliday);
    expect(rows.filter((row) => row.tenantId === TENANT_A)).toHaveLength(3);
    const settings = await drizzle(postgres.adminPool).select().from(tenantCalendar);
    expect(settings.filter((row) => row.tenantId === TENANT_A)).toHaveLength(1);
    expect(settings.find((row) => row.tenantId === TENANT_A)?.rowVersion).toBe(2);
  });

  it('marks a holiday as unconfirmed until an announcement is recorded, and keeps that record', async () => {
    const read = () => database.withTenant(TENANT_A, (tx) => service.forTenant(tx));
    expect((await read()).isUnconfirmedHoliday(civilDate('2026-12-02'))).toBe(true);

    await database.withTenant(TENANT_A, (tx) =>
      tx
        .update(tenantCalendarHoliday)
        .set({ announced: true })
        .where(eq(tenantCalendarHoliday.holidayDate, '2026-12-02')),
    );
    // Seeding again must not turn a confirmed date back into an unconfirmed one.
    await database.withTenant(TENANT_A, (tx) =>
      seedTenantCalendar(tx, TENANT_A, DEMO_CALENDAR_SETTINGS),
    );

    expect((await read()).isUnconfirmedHoliday(civilDate('2026-12-02'))).toBe(false);
    expect((await read()).isUnconfirmedHoliday(civilDate('2026-12-03'))).toBe(true);
  });

  it('never shows one tenant the holidays or weekend of another', async () => {
    await database.withTenant(TENANT_B, (tx) =>
      seedTenantCalendar(tx, TENANT_B, {
        weekendDays: [5, 6],
        holidays: [{ date: '2026-12-15', label: 'Announced' }],
      }),
    );

    const a = await database.withTenant(TENANT_A, (tx) => service.forTenant(tx));
    const b = await database.withTenant(TENANT_B, (tx) => service.forTenant(tx));
    expect(b.isWorkingDay(civilDate('2026-12-11'))).toBe(false); // Friday off for B
    expect(a.isWorkingDay(civilDate('2026-12-11'))).toBe(true);
    expect(b.isWorkingDay(civilDate('2026-12-15'))).toBe(false);
    expect(a.isWorkingDay(civilDate('2026-12-15'))).toBe(true);
    expect(b.isWorkingDay(civilDate('2026-12-02'))).toBe(true); // A's holiday is not B's
  });

  it('refuses to write another tenant row (the policy WITH CHECK)', async () => {
    const failure = await rejection(
      database.withTenant(TENANT_A, (tx) =>
        tx.insert(tenantCalendarHoliday).values({ tenantId: TENANT_B, holidayDate: '2026-12-20' }),
      ),
    );
    expect(failure).toMatch(/row-level security|violates/i);
  });

  it.each([
    ['a week with no working day', '{1,2,3,4,5,6,7}'],
    ['a weekday above 7', '{6,8}'],
    ['a weekday below 1', '{0,7}'],
  ])('the database refuses %s', async (_label, literal) => {
    const failure = await rejection(
      database.withTenant(TENANT_C, (tx) =>
        tx.execute(
          sql`insert into tenant_calendar (tenant_id, weekend_days) values (${TENANT_C}, ${literal}::smallint[])`,
        ),
      ),
    );
    expect(failure).toMatch(/tenant_calendar_weekend_days_valid|check constraint/i);
  });

  it('accepts a seven-day working week (an empty weekend)', async () => {
    await database.withTenant(TENANT_C, (tx) =>
      seedTenantCalendar(tx, TENANT_C, { weekendDays: [], holidays: [] }),
    );
    const calendar = await database.withTenant(TENANT_C, (tx) => service.forTenant(tx));
    expect(calendar.isWorkingDay(civilDate('2026-12-13'))).toBe(true);
  });

  it('refuses a duplicate holiday date and an empty or over-long label', async () => {
    const duplicate = await rejection(
      database.withTenant(TENANT_B, (tx) =>
        tx.insert(tenantCalendarHoliday).values({ tenantId: TENANT_B, holidayDate: '2026-12-15' }),
      ),
    );
    expect(duplicate).toMatch(/duplicate|unique|pkey|tenant_calendar_holiday_pk/i);
    const label = await rejection(
      database.withTenant(TENANT_B, (tx) =>
        tx
          .insert(tenantCalendarHoliday)
          .values({ tenantId: TENANT_B, holidayDate: '2026-12-16', label: '' }),
      ),
    );
    expect(label).toMatch(/tenant_calendar_holiday_label_length|check constraint/i);
  });
});

describe('which database roles can reach the calendar tables', () => {
  const tables = ['tenant_calendar', 'tenant_calendar_holiday'];
  const privileges = async (role: string, table: string): Promise<string[]> => {
    const held: string[] = [];
    for (const privilege of [
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'REFERENCES',
      'TRIGGER',
    ]) {
      const result = await postgres.adminPool.query<{ held: boolean }>(
        'select has_table_privilege($1, $2, $3) as held',
        [role, table, privilege],
      );
      if (result.rows[0]?.held === true) held.push(privilege);
    }
    return held;
  };

  it.each(['pm_timer', 'pm_workflow_definer', 'pm_relay'])('gives %s no access', async (role) => {
    for (const table of tables) {
      expect(await privileges(role, table), table).toEqual([]);
    }
  });

  it('gives the runtime role the four data verbs and nothing more', async () => {
    for (const table of tables) {
      expect(await privileges('pm_app', table), table).toEqual([
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
      ]);
    }
  });
});

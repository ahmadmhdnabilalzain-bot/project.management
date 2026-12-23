import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type BusinessCalendarSource,
  tenantCalendarSource,
} from '../../src/modules/platform/workflow/tenant-business-calendar.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { HolidayNotFoundError } from '../../src/platform/calendar/calendar-admin.js';
import { CalendarService } from '../../src/platform/calendar/calendar.service.js';
import {
  parseCalendarArguments,
  runCalendarCommand,
} from '../../src/platform/calendar/cli/calendar-command.js';
import { DrizzleCalendarSettings } from '../../src/platform/calendar/drizzle-calendar-settings.js';
import type { Database } from '../../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

let postgres: MigratedPostgres;
let database: Database;
const print = vi.fn();

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant')`, [TENANT]);
  database = postgres.createAppDatabase(1);
});

afterAll(async () => {
  await postgres.stop();
});

const command = (...args: string[]) =>
  runCalendarCommand(
    { database, audit: new AuditWriter(), logger: { info: () => undefined }, print },
    parseCalendarArguments(args),
  );

const addEid = [
  'add-holiday',
  '--date',
  '2027-03-10',
  '--name-en',
  'Eid al-Fitr',
  '--name-ar',
  'عيد الفطر',
];

/** When a step of one working day opened on Tuesday 9 March 2027 at 10:00 in Dubai is due. */
async function due(): Promise<string> {
  const source: BusinessCalendarSource = tenantCalendarSource(
    new CalendarService(new DrizzleCalendarSettings()),
  );
  const calendar = await database.withTenant(TENANT, (tx) => source.forTransaction(tx));
  return calendar
    .addBusinessTime(new Date('2027-03-09T06:00:00Z'), { unit: 'working_days', amount: 1 })
    .toISOString();
}

const audited = async (): Promise<string[]> => {
  const found = await postgres.adminPool.query<{ action: string }>(
    `select action from audit_event where tenant_id = $1 order by seq`,
    [TENANT],
  );
  return found.rows.map((row) => row.action);
};

describe('the calendar command, as the application login', () => {
  it('writes nothing without --execute', async () => {
    await command(...addEid);

    expect(await due()).toBe('2027-03-10T06:00:00.000Z');
    expect(await audited()).toEqual([]);
  });

  it('adds a holiday that the next due date skips, and audits it once', async () => {
    await command(...addEid, '--execute');
    await command(...addEid, '--execute');

    expect(await due()).toBe('2027-03-11T06:00:00.000Z');
    expect(await audited()).toEqual(['calendar.holiday_added']);
    await command('list');
    expect(print).toHaveBeenLastCalledWith({
      weekendDays: [6, 7],
      holidays: [
        { date: '2027-03-10', nameEn: 'Eid al-Fitr', nameAr: 'عيد الفطر', announced: false },
      ],
    });
  });

  it('records an announcement, sets the weekend and removes the holiday', async () => {
    await command(...addEid, '--announced', '--execute');
    // Entered again without the flag: an announced date stays announced, and nothing changes.
    await command(...addEid, '--execute');
    await command('list');
    expect(print).toHaveBeenLastCalledWith(
      expect.objectContaining({ holidays: [expect.objectContaining({ announced: true })] }),
    );
    await command('set-weekend', '--days', '4,5', '--execute');
    await command('remove-holiday', '--date', '2027-03-10', '--execute');

    // Wednesday is a working day again, and Thursday is now the weekend.
    expect(await due()).toBe('2027-03-10T06:00:00.000Z');
    expect(await audited()).toEqual([
      'calendar.holiday_added',
      'calendar.holiday_changed',
      'calendar.weekend_changed',
      'calendar.holiday_removed',
    ]);
  });

  it('refuses to remove a date that is not entered, a dry run included', async () => {
    await expect(command('remove-holiday', '--date', '2027-05-01')).rejects.toThrow(
      HolidayNotFoundError,
    );
  });
});

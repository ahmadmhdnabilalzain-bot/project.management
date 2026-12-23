/**
 * The calendar command's body: reads the arguments and runs one of them in the installation's
 * tenant. A change is only described unless `--execute` is given.
 */
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AuditWriter } from '../../audit/audit-writer.js';
import type { Database } from '../../database/database.js';
import {
  applyChange,
  type CalendarChange,
  type CalendarEntries,
  planChange,
  readCalendar,
} from '../calendar-admin.js';
import { civilDate, type IsoWeekday } from '../civil-date.js';

export const USAGE =
  'calendar list | set-weekend --days <1..7,..|none> [--execute] | ' +
  'add-holiday --date <YYYY-MM-DD> --name-en <name> --name-ar <name> [--announced] [--execute] | ' +
  'remove-holiday --date <YYYY-MM-DD> [--execute]';

/** The command was not understood: nothing was connected to. */
export class CalendarUsageError extends Error {
  constructor(problem: string) {
    super(`${problem}. Usage: ${USAGE}`);
    this.name = 'CalendarUsageError';
  }
}

export type CalendarCommand =
  | { readonly kind: 'list' }
  | { readonly kind: 'change'; readonly change: CalendarChange; readonly execute: boolean };

const MAX_NAME_LENGTH = 120;
const name = z
  .string()
  .trim()
  .min(1)
  .max(MAX_NAME_LENGTH)
  .refine((value) => !/\p{Cc}/u.test(value));

const WEEKDAYS: readonly IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];

export function parseCalendarArguments(args: readonly string[]): CalendarCommand {
  const [verb, ...rest] = args;
  const flags = readFlags(rest);
  const only = (...allowed: readonly string[]): void => {
    const extra = Object.keys(flags).filter((flag) => !allowed.includes(flag));
    if (extra.length > 0) {
      throw new CalendarUsageError(`${String(verb)} does not take --${extra.join(', --')}`);
    }
  };
  const execute = flags.execute === true;
  const changeTo = (change: CalendarChange): CalendarCommand => ({
    kind: 'change',
    change,
    execute,
  });
  switch (verb) {
    case 'list':
      only();
      return { kind: 'list' };
    case 'set-weekend':
      only('days', 'execute');
      return changeTo({ kind: 'set-weekend', days: readDays(flags.days) });
    case 'add-holiday':
      only('date', 'name-en', 'name-ar', 'announced', 'execute');
      return changeTo({
        kind: 'add-holiday',
        date: readDate(flags.date),
        nameEn: readName('name-en', flags['name-en']),
        nameAr: readName('name-ar', flags['name-ar']),
        announced: flags.announced === true,
      });
    case 'remove-holiday':
      only('date', 'execute');
      return changeTo({ kind: 'remove-holiday', date: readDate(flags.date) });
    default:
      throw new CalendarUsageError('the first word names what to do');
  }
}

function readFlags(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: false,
      options: {
        days: { type: 'string' },
        date: { type: 'string' },
        'name-en': { type: 'string' },
        'name-ar': { type: 'string' },
        announced: { type: 'boolean' },
        execute: { type: 'boolean' },
      },
    }).values;
  } catch (error) {
    throw new CalendarUsageError(error instanceof Error ? error.message : 'unreadable arguments');
  }
}

function readDays(value: string | undefined): IsoWeekday[] {
  if (value === 'none') return [];
  const parts = value?.split(',').map((part) => part.trim()) ?? [];
  const days = WEEKDAYS.filter((day) => parts.includes(String(day)));
  // Six at most, so a working day is left; a repeated or unknown entry makes the counts differ.
  if (parts.length === 0 || days.length !== parts.length || days.length === WEEKDAYS.length) {
    throw new CalendarUsageError('--days lists up to six of 1 (Monday) to 7 (Sunday), or none');
  }
  return days;
}

function readDate(value: string | undefined): string {
  try {
    return civilDate(value ?? '');
  } catch {
    throw new CalendarUsageError('--date must be a date such as 2027-01-31');
  }
}

function readName(flag: string, value: string | undefined): string {
  const parsed = name.safeParse(value);
  if (!parsed.success) {
    throw new CalendarUsageError(
      `--${flag} needs 1 to ${String(MAX_NAME_LENGTH)} characters on one line`,
    );
  }
  return parsed.data;
}

export interface CalendarCommandDependencies {
  readonly database: Pick<Database, 'client' | 'withTenant'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
  /** The answer of `list`, which an operator reads. */
  readonly print: (entries: CalendarEntries) => void;
}

/** The installation has no one tenant: it is not set up, or it holds more than one (L-059). */
export class NoInstallationTenantError extends Error {
  constructor() {
    super('This database does not hold exactly one tenant.');
    this.name = 'NoInstallationTenantError';
  }
}

export async function runCalendarCommand(
  { database, audit, logger, print }: CalendarCommandDependencies,
  command: CalendarCommand,
): Promise<void> {
  const found = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  const tenantId = found.rows[0]?.id ?? null;
  if (tenantId === null) throw new NoInstallationTenantError();
  await database.withTenant(tenantId, async (tx) => {
    if (command.kind === 'list') {
      print(await readCalendar(tx));
      return;
    }
    const { change, execute } = command;
    const planned = execute
      ? await applyChange(tx, audit, tenantId, change)
      : planChange(await readCalendar(tx), change);
    if (planned === undefined) {
      logger.info({ change: change.kind }, 'nothing to change: the calendar already says this');
      return;
    }
    logger.info(
      {
        action: planned.action,
        ...(change.kind === 'set-weekend' ? { days: change.days } : { date: change.date }),
      },
      execute
        ? 'calendar changed: due dates already set do not move'
        : 'dry run: nothing was written (add --execute)',
    );
  });
}

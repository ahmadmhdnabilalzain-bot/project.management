/**
 * `node dist/platform/calendar/cli/manage-calendar.js`: an operator enters the weekend and the
 * public holidays (docs/runbooks/working-calendar.md). Exit code 0: done. 2: the command was not
 * understood. 1: it could not be done, and the log says why.
 */
import { pino } from 'pino';
import { loadConfigFromProcess } from '../../../config/index.js';
import { AuditWriter } from '../../audit/audit-writer.js';
import { logFailure } from '../../audit/cli/log-failure.js';
import { createPool } from '../../database/create-pool.js';
import { Database } from '../../database/database.js';
import { HolidayNotFoundError } from '../calendar-admin.js';
import {
  CalendarUsageError,
  NoInstallationTenantError,
  parseCalendarArguments,
  runCalendarCommand,
} from './calendar-command.js';

const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

const logger = pino({ messageKey: 'message', base: { service: 'calendar' } });

async function run(): Promise<void> {
  const command = parseCalendarArguments(process.argv.slice(2));
  const config = loadConfigFromProcess();
  const database = new Database(
    createPool(config.database, (error) => {
      logFailure(logger, error, 'Idle database client error');
    }),
    config.database.statementTimeoutMs,
  );
  try {
    await database.assertRestrictedRuntimeRole();
    await runCalendarCommand(
      {
        database,
        audit: new AuditWriter(),
        logger,
        print: (entries) => process.stdout.write(`${JSON.stringify(entries, null, 2)}\n`),
      },
      command,
    );
  } finally {
    await database.onApplicationShutdown();
  }
}

run().catch((error: unknown) => {
  if (error instanceof CalendarUsageError) {
    logger.error({ errorName: error.name }, error.message);
    process.exitCode = EXIT_USAGE;
    return;
  }
  // These two say what to correct and hold no connection detail.
  if (error instanceof HolidayNotFoundError || error instanceof NoInstallationTenantError) {
    logger.error({ errorName: error.name }, error.message);
  } else {
    logFailure(logger, error, 'calendar could not finish');
  }
  process.exitCode = EXIT_FAILED;
});

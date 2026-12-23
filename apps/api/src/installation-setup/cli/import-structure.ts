/**
 * `node dist/installation-setup/cli/import-structure.js --project <code> --file <path> [--execute]`
 * (in the repository: `pnpm --filter @pm/api import:structure`). Adds the work packages and
 * locations of one project from a CSV file. A dry run unless told to execute. Steps and the file:
 * docs/runbooks/project-structure-import.md.
 *
 * Exit code 0: done, or the dry run is reported. 1: refused and nothing changed; a faulty file is
 * listed by line. 2: bad arguments, bad configuration or a failure; run it again.
 */
import { open } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { PinoLogger } from 'nestjs-pino';
import { ConfigValidationError, loadConfig } from '../../config/index.js';
import { logFailure } from '../../platform/audit/cli/log-failure.js';
import { createPool } from '../../platform/database/create-pool.js';
import { Database } from '../../platform/database/database.js';
import { registerSensitiveEnvironment } from '../../platform/redaction/registered-values.js';
import { InstallationNotReady } from '../installation-lists.js';
import { importStructure, StructureRefused } from '../structure/import-structure.js';
import { MAX_FILE_BYTES } from '../../modules/project-structure/import/structure-file.js';

const EXIT_REFUSED = 1;
const EXIT_ERROR = 2;
const ARGS_FROM = 2;
const USAGE = 'import-structure --project <code> --file <path> [--execute]';

class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

const logger = new PinoLogger({
  pinoHttp: { messageKey: 'message', base: { service: 'import-structure' } },
});

function readArguments(args: readonly string[]) {
  let values;
  try {
    ({ values } = parseArgs({
      // `pnpm run x -- --flag` passes the separator through.
      args: args[0] === '--' ? args.slice(1) : [...args],
      options: {
        project: { type: 'string' },
        file: { type: 'string' },
        execute: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'The arguments are unreadable.');
  }
  const { project, file, execute } = values;
  if (project === undefined || file === undefined) {
    throw new UsageError('Name the project and the file.');
  }
  return { projectCode: project, path: file, execute };
}

/** One open file for the size check and the read, so that both see the same file. */
async function readBounded(path: string): Promise<Buffer> {
  const handle = await open(path);
  try {
    if ((await handle.stat()).size > MAX_FILE_BYTES) throw new UsageError('The file is over 5 MB.');
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

async function readStructure(path: string): Promise<string> {
  const bytes = await readBounded(path);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new UsageError('The file is not UTF-8. In Excel, save it as "CSV UTF-8".');
  }
}

async function main(): Promise<void> {
  // Before anything connects: a wrong flag or file changes nothing.
  const { projectCode, path, execute } = readArguments(process.argv.slice(ARGS_FROM));
  const file = await readStructure(path);
  registerSensitiveEnvironment(process.env);
  const config = loadConfig(process.env);
  const app = new Database(
    createPool({ ...config.database, poolMax: 1 }, (error) => {
      logFailure(logger.logger, error, 'Idle database client error');
    }),
    config.database.statementTimeoutMs,
  );
  try {
    const report = await importStructure({ app, projectCode, file, execute, logger });
    logger.info(
      report,
      execute ? 'Structure imported' : 'Dry run: nothing was written. Add --execute to write.',
    );
  } finally {
    await app.onApplicationShutdown();
  }
}

main().catch((error: unknown) => {
  if (error instanceof StructureRefused || error instanceof InstallationNotReady) {
    for (const fault of error instanceof StructureRefused ? error.faults : []) {
      logger.error({ line: fault.line }, fault.message);
    }
    logger.error({ code: error.code }, `${error.message} Nothing was changed.`);
    process.exitCode = EXIT_REFUSED;
    return;
  }
  if (error instanceof UsageError) logger.error({ usage: USAGE }, error.message);
  // Names the variables and what is wrong with each; never a value.
  else if (error instanceof ConfigValidationError) logger.error(error.message);
  else logFailure(logger.logger, error, 'The structure could not be imported');
  process.exitCode = EXIT_ERROR;
});

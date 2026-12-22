/**
 * The republish command's body: reads the arguments, connects, runs `republishEvents` once and
 * releases. Arguments are bounded: one consumer and a time window, and nothing is sent without
 * `--execute` and a reason.
 */
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { readInstallationFromProcess } from '../config/client-folder-config.js';
import {
  loadRepublishConfigFromProcess,
  type RepublishConfig,
} from '../config/republish-config.js';
import { createPool } from '../platform/database/create-pool.js';
import { deferredDocumentJobs } from '../platform/documents/jobs/deferred-document-jobs.js';
import { deferredDatabase } from '../platform/database/deferred-database.js';
import { Database } from '../platform/database/database.js';
import { assertRestrictedRuntimeRole } from '../platform/database/runtime-role.js';
import {
  assertNoWorkForDisabledModules,
  createConsumerRegistry,
} from '../platform/events/consumers/define-consumer.js';
import { isSingleTenantProfile } from '../platform/installation/index.js';
import { BullmqEventTransport } from '../platform/events/relay/publisher.js';
import { OutboxWindowReader } from '../platform/events/republish/outbox-window.js';
import {
  REPUBLISH_REASONS,
  republishEvents,
  type RepublishReport,
  type RepublishRequest,
} from '../platform/events/republish/republish.js';
import { StaticSigningKeys } from '../platform/events/static-key-port.js';
import { reportStartupFailure } from '../platform/logging/startup-failure.js';
import {
  connectValkey,
  createProcessLogger,
  failOnUnhandledErrors,
  releaseAll,
} from './process-runtime.js';
import type { BuildConsumers } from './run-process.js';

export const USAGE =
  'republish --consumer <name> --since <ISO time with offset> [--until <ISO time>] ' +
  `[--execute --reason <${REPUBLISH_REASONS.join('|')}>]`;

/** The command was not understood: nothing was connected to. */
export class RepublishUsageError extends Error {
  constructor(problem: string) {
    super(`${problem}. Usage: ${USAGE}`);
    this.name = 'RepublishUsageError';
  }
}

export interface RepublishArguments {
  readonly consumer: string;
  readonly since: Date;
  readonly until?: Date;
  readonly execute: RepublishRequest['execute'];
}

const time = z.iso.datetime({ offset: true });
const reason = z.enum(REPUBLISH_REASONS);

export function parseRepublishArguments(
  args: readonly string[],
  now: Date = new Date(),
): RepublishArguments {
  const values = readFlags(args);
  const readTime = (flag: 'since' | 'until'): Date | undefined => {
    const value = values[flag];
    if (value === undefined) {
      return undefined;
    }
    if (!time.safeParse(value).success) {
      throw new RepublishUsageError(`--${flag} must be a time such as 2027-01-31T08:00:00Z`);
    }
    return new Date(value);
  };
  const since = readTime('since');
  const until = readTime('until');
  if (values.consumer === undefined || since === undefined) {
    throw new RepublishUsageError('--consumer and --since are required');
  }
  if (until !== undefined && !(since < until)) {
    throw new RepublishUsageError('--since must be before --until');
  }
  let execute: RepublishRequest['execute'];
  if (values.reason !== undefined && !reason.safeParse(values.reason).success) {
    throw new RepublishUsageError(`--reason must be one of ${REPUBLISH_REASONS.join(', ')}`);
  }
  if (values.execute === true) {
    if (values.reason === undefined) {
      throw new RepublishUsageError('--execute needs --reason');
    }
    execute = { reason: reason.parse(values.reason) };
  }
  if (until === undefined && !(since < now)) {
    throw new RepublishUsageError('--since is in the future');
  }
  return { consumer: values.consumer, since, ...(until === undefined ? {} : { until }), execute };
}

function readFlags(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: false,
      options: {
        consumer: { type: 'string' },
        since: { type: 'string' },
        until: { type: 'string' },
        reason: { type: 'string' },
        execute: { type: 'boolean' },
      },
    }).values;
  } catch (error) {
    throw new RepublishUsageError(error instanceof Error ? error.message : 'unreadable arguments');
  }
}

export async function runRepublishCommand(
  build: BuildConsumers,
  config: RepublishConfig,
  args: RepublishArguments,
): Promise<RepublishReport> {
  const logger = createProcessLogger(config, 'republish');
  // It publishes and runs no handler, so the database the consumers would use stays unbound.
  const consumers = build(
    logger,
    config.moduleSwitches,
    deferredDatabase(),
    deferredDocumentJobs(),
  );
  const consumer = createConsumerRegistry(consumers).find(args.consumer);
  if (consumer === undefined) {
    const known = consumers.map((entry) => entry.name).join(', ') || 'none';
    throw new RepublishUsageError(`no consumer is named "${args.consumer}" (registered: ${known})`);
  }
  assertNoWorkForDisabledModules([consumer], config.moduleSwitches);

  const onError = (error: Error): void => {
    logger.error({ err: error }, 'database connection error');
  };
  const relayPool = createPool(config.database, onError);
  const database = new Database(
    createPool({ ...config.database, url: config.auditDatabaseUrl }, onError),
    config.database.statementTimeoutMs,
    { logger },
  );
  const valkey = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: 1 }, logger);
  const transport = new BullmqEventTransport(valkey, logger);
  try {
    await assertRestrictedRuntimeRole(relayPool, 'relay');
    await database.assertRestrictedRuntimeRole();
    // As the relay and the worker: one client per installation (L-059).
    if (isSingleTenantProfile(config.deploymentProfile)) {
      await database.installation.check();
    }
    const report = await republishEvents(
      {
        outbox: new OutboxWindowReader(relayPool),
        transport,
        signingKeys: new StaticSigningKeys(config.signing),
        database,
        logger,
        queueWaitingLimit: config.relay.queueWaitingLimit,
        publishTimeoutMs: config.relay.publishTimeoutMs,
      },
      { ...args, consumer },
    );
    logger.info(
      { ...report },
      report.executed ? 'republish finished' : 'dry run: nothing was sent (add --execute)',
    );
    return report;
  } finally {
    await releaseAll(
      [
        ['publisher', () => transport.close()],
        [
          'valkey',
          () => {
            valkey.disconnect();
          },
        ],
        ['relay database', () => relayPool.end()],
        ['database', () => database.onApplicationShutdown()],
      ],
      logger,
    );
  }
}

/** Exit code 0 when done, 2 for a command that was not understood, 1 for anything else. */
export async function runRepublish(
  build: BuildConsumers,
  argv: readonly string[],
): Promise<number> {
  const boot = createProcessLogger(
    { logLevel: 'info', ...readInstallationFromProcess() },
    'republish',
  );
  failOnUnhandledErrors(boot);
  try {
    const args = parseRepublishArguments(argv);
    await runRepublishCommand(build, loadRepublishConfigFromProcess(), args);
    return 0;
  } catch (error) {
    if (error instanceof RepublishUsageError) {
      boot.fatal({ code: 'USAGE' }, error.message);
      return 2;
    }
    reportStartupFailure('republish', error);
    return 1;
  }
}

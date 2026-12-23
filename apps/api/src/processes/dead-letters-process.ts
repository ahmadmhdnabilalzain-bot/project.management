/**
 * The operator command of ADR-0013 D5: what stopped on the way (dead-lettered deliveries,
 * quarantined outbox rows, a canonical copy left queued) and how to send it on. It reads by
 * default and changes something only with `--execute`. It shows ids and codes, never a payload.
 */
import { readInstallationFromProcess } from '../config/client-folder-config.js';
import { loadOperatorConfigFromProcess, type OperatorConfig } from '../config/process-config.js';
import { createPool } from '../platform/database/create-pool.js';
import { Database } from '../platform/database/database.js';
import { deferredDatabase } from '../platform/database/deferred-database.js';
import { assertRestrictedRuntimeRole } from '../platform/database/runtime-role.js';
import { deferredDocumentJobs } from '../platform/documents/jobs/deferred-document-jobs.js';
import {
  bullmqFailedJobSource,
  DeadLetterQueue,
  type DeadLetterEntry,
} from '../platform/events/consumers/dead-letter.js';
import {
  assertNoWorkForDisabledModules,
  createConsumerRegistry,
  type ConsumerRegistry,
} from '../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../platform/events/observability/ports.js';
import { Outbox } from '../platform/events/outbox.js';
import { PgRelayStore, type QuarantinedRow } from '../platform/events/relay/relay-store.js';
import { isSingleTenantProfile } from '../platform/installation/index.js';
import { reportStartupFailure } from '../platform/logging/startup-failure.js';
import { restartCopy, type CopyRestartReport } from './copy-restart.js';
import {
  type DeadLetterArguments,
  DeadLetterUsageError,
  parseDeadLetterArguments,
} from './dead-letters-arguments.js';
import {
  connectValkey,
  createProcessLogger,
  failOnUnhandledErrors,
  releaseAll,
} from './process-runtime.js';
import type { BuildConsumers } from './run-process.js';

export type DeadLetterReport =
  | {
      readonly consumers: readonly { readonly consumer: string; readonly failed: number }[];
      readonly quarantined: number;
    }
  | { readonly entries: readonly DeadLetterEntry[] }
  | {
      readonly executed: boolean;
      /** Moved back to waiting, or, without `--execute`, what would be. */
      readonly requeued: readonly string[];
      readonly skipped: readonly string[];
    }
  | { readonly executed: boolean; readonly entry: DeadLetterEntry }
  | { readonly rows: readonly QuarantinedRow[] }
  | { readonly executed: boolean; readonly released: boolean }
  | CopyRestartReport;

interface Tools {
  readonly registry: ConsumerRegistry;
  readonly queue: DeadLetterQueue;
  readonly store: PgRelayStore;
  readonly relayPool: ReturnType<typeof createPool>;
  readonly database: Database;
  readonly config: OperatorConfig;
  readonly logger: EventLogger;
}

async function perform(tools: Tools, args: DeadLetterArguments): Promise<DeadLetterReport> {
  const { queue, store, logger } = tools;
  switch (args.action) {
    case 'list': {
      if (args.consumer !== undefined) {
        const entries = await queue.list(args.consumer, { limit: args.limit });
        for (const entry of entries) {
          logger.info({ consumer: args.consumer, ...entry }, 'dead letter');
        }
        return { entries };
      }
      const consumers = await Promise.all(
        tools.registry.consumers.map(async ({ name }) => ({
          consumer: name,
          failed: await queue.count(name),
        })),
      );
      const { quarantined } = await store.backlog();
      logger.info({ consumers, quarantined }, 'dead letters and quarantined rows');
      return { consumers, quarantined };
    }
    case 'replay': {
      if (args.execute) {
        const consumer = tools.registry.find(args.consumer);
        // A replay into a switched-off module would wait for a worker that does not run it.
        assertNoWorkForDisabledModules(
          consumer === undefined ? [] : [consumer],
          tools.config.moduleSwitches,
        );
      }
      const result = await queue.requeue(
        args.consumer,
        args.eventId === undefined ? { all: true } : { eventId: args.eventId },
        { limit: args.limit, force: args.force, dryRun: !args.execute },
      );
      const report = { executed: args.execute, ...result };
      logger.info(
        { consumer: args.consumer, ...report },
        args.execute ? 'replayed' : 'dry run: nothing was moved (add --execute)',
      );
      return report;
    }
    case 'discard': {
      const entry = await queue.discard(args.consumer, args.eventId, args.reason, {
        dryRun: !args.execute,
      });
      if (!args.execute) {
        logger.info(
          { consumer: args.consumer, ...entry },
          'dry run: nothing was removed (add --execute)',
        );
      }
      return { executed: args.execute, entry };
    }
    case 'quarantine-list': {
      const rows = await store.listQuarantined(args.limit);
      for (const row of rows) {
        logger.info({ ...row }, 'quarantined row');
      }
      logger.info({ count: rows.length }, 'quarantine list');
      return { rows };
    }
    case 'quarantine-release': {
      const released = args.execute && (await store.releaseQuarantine(args.eventId));
      logger.info(
        { eventId: args.eventId, executed: args.execute, released },
        args.execute ? 'quarantine release' : 'dry run: nothing was released (add --execute)',
      );
      return { executed: args.execute, released };
    }
    case 'copy-restart': {
      if (args.execute && !tools.config.moduleSwitches.isEnabled('document-control')) {
        throw new Error('Document control is switched off: no worker would make the copy.');
      }
      const report = await restartCopy(
        { outboxReader: tools.relayPool, database: tools.database, outbox: new Outbox() },
        args,
      );
      logger.info(
        { attachmentId: args.attachmentId, ...report },
        args.execute ? 'canonical copy restart' : 'dry run: nothing was asked (add --execute)',
      );
      return report;
    }
  }
}

export async function runDeadLetterCommand(
  build: BuildConsumers,
  config: OperatorConfig,
  args: DeadLetterArguments,
  injected?: EventLogger,
): Promise<DeadLetterReport> {
  const logger = injected ?? createProcessLogger(config, 'dead-letters');
  // No handler runs here, so what the consumers would use stays unbound.
  const registry = createConsumerRegistry(
    build(logger, config.moduleSwitches, deferredDatabase(), deferredDocumentJobs()),
  );
  const named = 'consumer' in args ? args.consumer : undefined;
  if (named !== undefined && registry.find(named) === undefined) {
    const known = registry.consumers.map((entry) => entry.name).join(', ') || 'none';
    throw new DeadLetterUsageError(`no consumer is named "${named}" (registered: ${known})`);
  }
  const processLogger = createProcessLogger(config, 'dead-letters');
  const onError = (error: Error): void => {
    processLogger.error({ err: error }, 'database connection error');
  };
  const relayPool = createPool({ ...config.database, url: config.relayDatabaseUrl }, onError);
  const database = new Database(
    createPool(config.database, onError),
    config.database.statementTimeoutMs,
    { logger: processLogger },
  );
  const valkey = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: 1 }, processLogger);
  const queue = new DeadLetterQueue(registry, bullmqFailedJobSource(valkey), logger);
  try {
    await assertRestrictedRuntimeRole(relayPool, 'relay');
    await database.assertRestrictedRuntimeRole();
    // As the relay and the worker: one client per installation (L-059).
    if (isSingleTenantProfile(config.deploymentProfile)) {
      await database.installation.check();
    }
    return await perform(
      {
        registry,
        queue,
        store: new PgRelayStore(relayPool),
        relayPool,
        database,
        config,
        logger,
      },
      args,
    );
  } finally {
    await releaseAll(
      [
        ['queues', () => queue.close()],
        [
          'valkey',
          () => {
            valkey.disconnect();
          },
        ],
        ['relay database', () => relayPool.end()],
        ['database', () => database.onApplicationShutdown()],
      ],
      processLogger,
    );
  }
}

/** Exit code 0 when done, 2 for a command that was not understood, 1 for anything else. */
export async function runDeadLetters(
  build: BuildConsumers,
  argv: readonly string[],
): Promise<number> {
  const boot = createProcessLogger(
    { logLevel: 'info', ...readInstallationFromProcess() },
    'dead-letters',
  );
  failOnUnhandledErrors(boot);
  try {
    const args = parseDeadLetterArguments(argv);
    await runDeadLetterCommand(build, loadOperatorConfigFromProcess(), args);
    return 0;
  } catch (error) {
    if (error instanceof DeadLetterUsageError) {
      boot.fatal({ code: 'USAGE' }, error.message);
      return 2;
    }
    reportStartupFailure('dead-letters', error);
    return 1;
  }
}

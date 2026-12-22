import { observePool } from '../platform/telemetry/metrics/db-pool-metrics.js';
import type { WorkerConfig } from '../config/process-config.js';
import { createPool } from '../platform/database/create-pool.js';
import { Database } from '../platform/database/database.js';
import { systemClock } from '../platform/events/clock.js';
import {
  bullmqWorkerFactory,
  ConsumerWorkers,
} from '../platform/events/consumers/consumer-workers.js';
import {
  type ConsumerDefinition,
  assertBindable,
  assertNoWorkForDisabledModules,
  createConsumerRegistry,
} from '../platform/events/consumers/define-consumer.js';
import { assertPoolFits } from '../platform/events/consumers/pool-fit.js';
import { createOtelEventMetrics } from '../platform/events/observability/otel-metrics.js';
import { BullmqEventTransport } from '../platform/events/relay/publisher.js';
import { assertValkeyPolicy } from '../platform/events/relay/valkey.js';
import { StaticVerifyKeys } from '../platform/events/static-key-port.js';
import { isSingleTenantProfile } from '../platform/installation/index.js';
import { type HealthProbes, startHealthServer } from './health-server.js';
import {
  connectValkey,
  createProcessLogger,
  releaseAll,
  type RunningProcess,
} from './process-runtime.js';

export interface RunningWorker extends RunningProcess {
  /** Turns readiness off ahead of the stop, when something else has to stop first. */
  drain(): void;
}

export async function startWorkerProcess(
  config: WorkerConfig,
  consumers: readonly ConsumerDefinition[],
  {
    companion = { isAlive: () => true, checks: {} },
    database: deferred,
  }: {
    /** The relay of `--with-relay`, whose health this process's routes report too. */
    readonly companion?: HealthProbes;
    /** Receives this process's database, for consumers built before it existed. */
    readonly database?: { bind(database: Database): void };
  } = {},
): Promise<RunningWorker> {
  assertNoWorkForDisabledModules(consumers, config.moduleSwitches);
  assertPoolFits(consumers, config.database.poolMax);
  assertBindable(consumers, deferred);
  const logger = createProcessLogger(config, 'worker');
  const keys = new StaticVerifyKeys(config.verifyKeys);
  const pool = createPool(config.database, (error) => {
    logger.error({ err: error }, 'database connection error');
  });
  observePool(pool, 'worker');
  const database = new Database(pool, config.database.statementTimeoutMs, { logger });
  deferred?.bind(database);
  // BullMQ workers block on Valkey and require unlimited retries; probes use their own connection.
  const queues = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: null }, logger);
  const probe = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: 1 }, logger);
  const inspector = new BullmqEventTransport(probe, logger);
  const workers = new ConsumerWorkers(createConsumerRegistry(consumers), {
    runtime: { database, keys, clock: systemClock, logger, metrics: createOtelEventMetrics() },
    workerFactory: bullmqWorkerFactory(queues),
    inspector,
    logger,
  });
  const releaseResources = [
    // Active jobs finish first, then what they use is released.
    ['consumers', () => workers.close()],
    [
      'valkey',
      () => {
        queues.disconnect();
      },
    ],
    [
      'probe',
      () => {
        probe.disconnect();
      },
    ],
    ['database', () => database.onApplicationShutdown()],
  ] as const;

  const installation = isSingleTenantProfile(config.deploymentProfile)
    ? database.installation
    : null;
  const installationCheck = installation?.check ?? null;
  const installationDetails = installation && {
    installation: () => (installation.status() === 'down' ? 'down' : 'up'),
  };

  try {
    await database.assertRestrictedRuntimeRole();
    await installationCheck?.();
    await workers.start();
  } catch (error) {
    await releaseAll(releaseResources, logger);
    throw error;
  }

  const health = await startHealthServer({
    host: config.host,
    port: config.healthPort,
    timeoutMs: config.readinessTimeoutMs,
    isAlive: companion.isAlive,
    ...(installationDetails && { details: installationDetails }),
    checks: {
      ...companion.checks,
      database: () => database.assertRestrictedRuntimeRole(),
      valkey: async () => {
        assertValkeyPolicy(await inspector.memoryReport());
      },
    },
  });
  logger.info(
    {
      deploymentProfile: config.deploymentProfile,
      consumers: consumers.length,
      modulesDisabled: config.moduleSwitches.disabled,
    },
    'worker started',
  );
  if (consumers.length === 0) {
    logger.info('no consumer is registered: this worker runs none');
  }

  return {
    healthPort: health.port,
    installationCheck,
    drain: () => {
      health.drain();
    },
    stop: () => {
      health.drain();
      return releaseAll([...releaseResources, ['health', () => health.close()]], logger);
    },
  };
}

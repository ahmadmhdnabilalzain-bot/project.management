import { observePool } from '../platform/telemetry/metrics/db-pool-metrics.js';
import { setTimeout as delay } from 'node:timers/promises';
import type { RelayConfig } from '../config/process-config.js';
import { createPool } from '../platform/database/create-pool.js';
import { assertRestrictedRuntimeRole } from '../platform/database/runtime-role.js';
import { systemClock } from '../platform/events/clock.js';
import {
  type ConsumerDefinition,
  assertNoWorkForDisabledModules,
  createConsumerRegistry,
} from '../platform/events/consumers/define-consumer.js';
import { createOtelEventMetrics } from '../platform/events/observability/otel-metrics.js';
import { BullmqEventTransport } from '../platform/events/relay/publisher.js';
import { runRelayLoop } from '../platform/events/relay/relay-loop.js';
import { PgRelayStore } from '../platform/events/relay/relay-store.js';
import { EventRelay } from '../platform/events/relay/relay.js';
import { RetentionPurge } from '../platform/events/retention/retention-purge.js';
import { PgRetentionStore } from '../platform/events/retention/retention-store.js';
import { assertValkeyPolicy } from '../platform/events/relay/valkey.js';
import { StaticSigningKeys } from '../platform/events/static-key-port.js';
import {
  assertSingleTenantInstallation,
  InstallationMonitor,
  isSingleTenantProfile,
} from '../platform/installation/index.js';
import { type HealthProbes, startHealthServer } from './health-server.js';
import {
  connectValkey,
  createProcessLogger,
  releaseAfterLoop,
  releaseAll,
  type RunningProcess,
} from './process-runtime.js';
import { RelayHealth } from './relay-health.js';

/** Aborting is how a sleep ends early; anything else is a real failure. */
const sleep = async (ms: number, signal: AbortSignal): Promise<void> => {
  try {
    await delay(ms, undefined, { signal });
  } catch (error) {
    if (!signal.aborted) {
      throw error;
    }
  }
};

export interface RunningRelay extends RunningProcess {
  readonly probes: HealthProbes;
}

export async function startRelayProcess(
  config: RelayConfig,
  consumers: readonly ConsumerDefinition[],
  /** False with `--with-relay`: the worker's routes carry these probes instead. */
  { serveHealth = true }: { readonly serveHealth?: boolean } = {},
): Promise<RunningRelay> {
  assertNoWorkForDisabledModules(consumers, config.moduleSwitches);
  const logger = createProcessLogger(config, 'relay');
  const signingKeys = new StaticSigningKeys(config.signing);
  const pool = createPool(config.database, (error) => {
    logger.error({ err: error }, 'database connection error');
  });
  observePool(pool, 'relay');
  // Commands fail fast instead of queueing forever through an outage: the loop backs off.
  const valkey = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: 1 }, logger);
  const transport = new BullmqEventTransport(valkey, logger);
  const purge = new RetentionPurge({
    store: new PgRetentionStore(pool),
    outboxRetentionDays: config.outboxRetentionDays,
    clock: systemClock,
    logger,
  });
  const relay = new EventRelay({
    purge,
    settings: config.relay,
    store: new PgRelayStore(pool),
    publisher: transport,
    inspector: transport,
    queueStats: transport,
    signingKeys,
    subscriptions: createConsumerRegistry(consumers).subscriptions,
    clock: systemClock,
    logger,
    metrics: createOtelEventMetrics(),
  });
  const releaseResources = [
    ['publisher', () => transport.close()],
    [
      'valkey',
      () => {
        valkey.disconnect();
      },
    ],
    ['database', () => pool.end()],
  ] as const;

  const installation = isSingleTenantProfile(config.deploymentProfile)
    ? new InstallationMonitor(() => assertSingleTenantInstallation(pool))
    : null;
  const installationCheck = installation?.check ?? null;
  const installationDetails = installation && {
    installation: () => (installation.status() === 'down' ? 'down' : 'up'),
  };

  try {
    await assertRestrictedRuntimeRole(pool, 'relay');
    await installationCheck?.();
    await relay.start();
  } catch (error) {
    await releaseAll(releaseResources, logger);
    throw error;
  }

  const abort = new AbortController();
  const relayHealth = new RelayHealth({ relay, isStopping: () => abort.signal.aborted });
  const loop = runRelayLoop(
    { relay: relayHealth, settings: config.relay, logger, sleep },
    abort.signal,
  )
    .catch((error: unknown) => {
      logger.error({ err: error, code: 'RELAY_LOOP_STOPPED' }, 'relay loop stopped');
    })
    .finally(() => {
      relayHealth.loopStopped();
    });

  const probes: HealthProbes = {
    isAlive: relayHealth.probes.isAlive,
    checks: {
      database: () => assertRestrictedRuntimeRole(pool, 'relay'),
      valkey: async () => {
        assertValkeyPolicy(await transport.memoryReport());
      },
      ...relayHealth.probes.checks,
    },
    ...(installationDetails && { details: installationDetails }),
  };
  const health = serveHealth
    ? await startHealthServer({
        host: config.host,
        port: config.healthPort,
        timeoutMs: config.readinessTimeoutMs,
        ...probes,
      })
    : undefined;
  logger.info(
    {
      deploymentProfile: config.deploymentProfile,
      modulesDisabled: config.moduleSwitches.disabled,
    },
    'relay started',
  );

  return {
    healthPort: health?.port ?? 0,
    installationCheck,
    // Beside a worker, `database` and `valkey` are the worker's. The relay has its own login.
    probes: {
      isAlive: probes.isAlive,
      checks: {
        relayDatabase: () => assertRestrictedRuntimeRole(pool, 'relay'),
        ...relayHealth.probes.checks,
      },
    },
    stop: () => {
      health?.drain();
      abort.abort();
      return releaseAfterLoop(
        loop,
        [...releaseResources, ['health', () => health?.close()]],
        logger,
      );
    },
  };
}

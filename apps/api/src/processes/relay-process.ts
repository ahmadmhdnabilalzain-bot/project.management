import { setTimeout as delay } from 'node:timers/promises';
import type { RelayConfig } from '../config/process-config.js';
import { createPool } from '../platform/database/create-pool.js';
import { assertRestrictedRuntimeRole } from '../platform/database/runtime-role.js';
import { systemClock } from '../platform/events/clock.js';
import {
  type ConsumerDefinition,
  createConsumerRegistry,
} from '../platform/events/consumers/define-consumer.js';
import { createOtelEventMetrics } from '../platform/events/observability/otel-metrics.js';
import { BullmqEventTransport } from '../platform/events/relay/publisher.js';
import { runRelayLoop } from '../platform/events/relay/relay-loop.js';
import { PgRelayStore } from '../platform/events/relay/relay-store.js';
import { EventRelay, type TickOutcome } from '../platform/events/relay/relay.js';
import { assertValkeyPolicy } from '../platform/events/relay/valkey.js';
import { StaticSigningKeys } from '../platform/events/static-key-port.js';
import { startHealthServer } from './health-server.js';
import {
  connectValkey,
  createProcessLogger,
  releaseAll,
  type RunningProcess,
} from './process-runtime.js';

/** A loop that has not completed a tick for this long is stuck (ADR-0018 O7). */
const STALL_LIMIT_MS = 30_000;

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

export async function startRelayProcess(
  config: RelayConfig,
  consumers: readonly ConsumerDefinition[],
): Promise<RunningProcess> {
  const logger = createProcessLogger(config, 'relay');
  const signingKeys = new StaticSigningKeys(config.signing);
  const pool = createPool(config.database, (error) => {
    logger.error({ err: error }, 'database connection error');
  });
  // Commands fail fast instead of queueing forever through an outage: the loop backs off.
  const valkey = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: 1 }, logger);
  const transport = new BullmqEventTransport(valkey);
  const relay = new EventRelay({
    settings: config.relay,
    store: new PgRelayStore(pool),
    publisher: transport,
    inspector: transport,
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

  try {
    await assertRestrictedRuntimeRole(pool, 'relay');
    await relay.start();
  } catch (error) {
    await releaseAll(releaseResources, logger);
    throw error;
  }

  const abort = new AbortController();
  let lastTickAt = Date.now();
  let loopStopped = false;
  const tick = async (): Promise<TickOutcome> => {
    const outcome = await relay.tick();
    lastTickAt = Date.now();
    return outcome;
  };
  const loop = runRelayLoop(
    { relay: { tick }, settings: config.relay, logger, sleep },
    abort.signal,
  )
    .catch((error: unknown) => {
      logger.error({ err: error, code: 'RELAY_LOOP_STOPPED' }, 'relay loop stopped');
    })
    .finally(() => {
      loopStopped = true;
    });

  const health = await startHealthServer({
    host: config.host,
    port: config.healthPort,
    timeoutMs: config.readinessTimeoutMs,
    isAlive: () => !loopStopped || abort.signal.aborted,
    checks: {
      database: () => assertRestrictedRuntimeRole(pool, 'relay'),
      valkey: async () => {
        assertValkeyPolicy(await transport.memoryReport());
      },
      relay: () =>
        relay.isReady() && Date.now() - lastTickAt < STALL_LIMIT_MS
          ? Promise.resolve()
          : Promise.reject(new Error('the relay loop is not publishing')),
    },
  });
  logger.info({ deploymentProfile: config.deploymentProfile }, 'relay started');

  return {
    healthPort: health.port,
    stop: () => {
      health.drain();
      abort.abort();
      return releaseAll(
        [['loop', () => loop], ...releaseResources, ['health', () => health.close()]],
        logger,
      );
    },
  };
}

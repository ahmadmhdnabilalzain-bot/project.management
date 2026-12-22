/**
 * Connection-pool metrics (ADR-0018 O8), read from the pool at every export.
 *
 * Not the pg instrumentation's own: it updates its counts only when the pool connects, acquires,
 * releases or removes a connection. An exhausted pool whose queries hang does none of these, so
 * the waiting requests, the one thing an alert needs then, would never show.
 */
import { type Meter, metrics } from '@opentelemetry/api';
import { createGauge } from './instruments.js';
import { DB_POOL_METER, type DbPoolRole } from './registry.js';

/** The parts of a `pg.Pool` that are read. */
export interface ObservablePool {
  readonly totalCount: number;
  readonly idleCount: number;
  readonly waitingCount: number;
  /** True once `end()` was called: the pool reports nothing from then on. */
  readonly ending: boolean;
  readonly options: { readonly max?: number | undefined };
}

/**
 * Reports one pool under its role. The role tells two pools of one process apart (`--with-relay`).
 * With telemetry off the global meter does nothing.
 */
export function observePool(
  pool: ObservablePool,
  role: DbPoolRole,
  meter: Meter = metrics.getMeter(DB_POOL_METER),
): void {
  const attributes = { 'pm.db.pool.role': role };
  createGauge(meter, 'db.client.connection.count', (result) => {
    if (!pool.ending) {
      result.observe(pool.idleCount, { ...attributes, 'db.client.connection.state': 'idle' });
      result.observe(pool.totalCount - pool.idleCount, {
        ...attributes,
        'db.client.connection.state': 'used',
      });
    }
  });
  createGauge(meter, 'db.client.connection.max', (result) => {
    if (!pool.ending && pool.options.max !== undefined) {
      result.observe(pool.options.max, attributes);
    }
  });
  createGauge(meter, 'db.client.connection.pending_requests', (result) => {
    if (!pool.ending) {
      result.observe(pool.waitingCount, attributes);
    }
  });
}

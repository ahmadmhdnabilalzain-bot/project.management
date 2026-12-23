import type { EventEnvelope } from '@pm/contracts';
import { InMemoryEventMetrics, type EventLogger } from '../observability/ports.js';
import { createSubscriptionLookup } from '../subscriptions.js';
import { FakeRelayStore } from './fake-relay-store.js';
import { InMemoryEventKeys } from './in-memory-key-port.js';
import type { EventPublisher } from '../relay/publisher.js';
import type { ClaimedRow } from '../relay/relay-store.js';
import { EventRelay, type RelaySettings } from '../relay/relay.js';
import type { QueueStats, QueueStatsReader } from '../relay/queue-stats.js';
import type { ValkeyInspector, ValkeyMemoryReport } from '../relay/valkey.js';

export const SETTINGS: RelaySettings = {
  batchSize: 10,
  leaseSeconds: 60,
  pollIntervalMs: 100,
  publishTimeoutMs: 1_000,
  maxClaims: 3,
  maxRefundedFailures: 20,
  queueWaitingLimit: 100,
  valkeyPolicyCheckIntervalMs: 1_000,
};

export const GIB = 1024 ** 3;
export const HEALTHY: ValkeyMemoryReport = {
  maxmemoryPolicy: 'noeviction',
  maxmemoryBytes: GIB,
  usedMemoryBytes: GIB / 10,
};
export const SECRET_MARKER = 'PAYLOAD-CONTENT-MUST-NOT-LEAK';

export class MutableClock {
  private ms = Date.parse('2026-12-07T12:00:00.000Z');
  now(): Date {
    return new Date(this.ms);
  }
  advance(ms: number): void {
    this.ms += ms;
  }
}

export class RecordingPublisher implements EventPublisher {
  readonly published: { consumer: string; envelope: EventEnvelope }[] = [];
  failOnCall: number | undefined;
  /** What a failing call rejects with. Defaults to a refused connection (a transport failure). */
  failWith: Error = Object.assign(new Error(`connect ECONNREFUSED ${SECRET_MARKER}`), {
    code: 'ECONNREFUSED',
  });
  /** Fail only calls whose event has this aggregate version (a deterministic, per-row failure). */
  failForVersion: number | undefined;
  hang = false;
  private calls = 0;

  publish(consumer: string, envelope: EventEnvelope): Promise<void> {
    this.calls += 1;
    if (this.hang) {
      return new Promise<void>(() => undefined);
    }
    if (
      (this.failOnCall !== undefined && this.calls >= this.failOnCall) ||
      (this.failForVersion !== undefined && envelope.aggregateVersion === this.failForVersion)
    ) {
      return Promise.reject(this.failWith);
    }
    this.published.push({ consumer, envelope });
    return Promise.resolve();
  }
}

export class StubInspector implements ValkeyInspector {
  report: ValkeyMemoryReport = HEALTHY;
  waiting: Record<string, number> = {};
  memoryReport(): Promise<ValkeyMemoryReport> {
    return Promise.resolve(this.report);
  }
  waitingJobs(): Promise<Readonly<Record<string, number>>> {
    return Promise.resolve(this.waiting);
  }
}

export class StubQueueStats implements QueueStatsReader {
  result: Record<string, QueueStats> = {};
  failWith: Error | undefined;
  reads = 0;
  queueStats(): Promise<Readonly<Record<string, QueueStats>>> {
    this.reads += 1;
    return this.failWith === undefined
      ? Promise.resolve(this.result)
      : Promise.reject(this.failWith);
  }
}

export class StubPurge {
  runs = 0;
  failWith: Error | undefined;
  runIfDue(): Promise<void> {
    this.runs += 1;
    return this.failWith === undefined ? Promise.resolve() : Promise.reject(this.failWith);
  }
}

export class RecordingLogger implements EventLogger {
  readonly lines: string[] = [];
  info(fields: Readonly<Record<string, unknown>>, message: string): void {
    this.lines.push(JSON.stringify({ fields, message }));
  }
  warn(fields: Readonly<Record<string, unknown>>, message: string): void {
    this.lines.push(JSON.stringify({ fields, message }));
  }
  error(fields: Readonly<Record<string, unknown>>, message: string): void {
    this.lines.push(JSON.stringify({ fields, message }));
  }
}

export class ToggleKeys extends InMemoryEventKeys {
  failSigning = false;
  override sign(keyId: string, message: Uint8Array): Promise<Uint8Array> {
    return this.failSigning ? Promise.reject(new Error('kms down')) : super.sign(keyId, message);
  }
}

export const row = (seq: number, overrides: Partial<ClaimedRow> = {}): ClaimedRow => ({
  id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
  seq,
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  projectId: null,
  eventType: 'workflow.closed.v1',
  aggregateType: 'workflow_instance',
  aggregateId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: seq,
  payload: { note: SECRET_MARKER },
  actorType: 'system',
  actorId: null,
  occurredAt: new Date('2026-12-07T11:59:00.000Z'),
  correlationId: 'req-1',
  causationId: null,
  traceparent: null,
  tracestate: null,
  rulePackVersion: null,
  ...overrides,
});

export function setup(
  options: { consumers?: readonly string[]; settings?: Partial<RelaySettings> } = {},
) {
  const clock = new MutableClock();
  const store = new FakeRelayStore(clock);
  const publisher = new RecordingPublisher();
  const inspector = new StubInspector();
  const keys = new ToggleKeys();
  keys.rotateTo('k1');
  const logger = new RecordingLogger();
  const metrics = new InMemoryEventMetrics();
  const consumers = options.consumers ?? ['alpha'];
  const stats = new StubQueueStats();
  const purge = new StubPurge();
  const relay = new EventRelay({
    queueStats: stats,
    purge,
    settings: { ...SETTINGS, ...options.settings },
    store,
    publisher,
    inspector,
    signingKeys: keys,
    subscriptions: createSubscriptionLookup(
      consumers.map((name) => ({ name, subscribes: ['workflow.closed.v1'] })),
    ),
    clock,
    logger,
    metrics,
    relayId: 'relay-a',
  });
  return { clock, store, publisher, inspector, keys, logger, metrics, stats, purge, relay };
}

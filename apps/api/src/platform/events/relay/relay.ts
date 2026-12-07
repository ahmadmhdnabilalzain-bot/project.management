import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { EventEnvelope } from '@pm/contracts';
import type { Clock } from '../clock.js';
import { signEnvelope } from '../envelope.js';
import type { EventSigningKeys } from '../key-port.js';
import {
  EVENT_METRICS,
  type EventLogger,
  type EventMetrics,
  InMemoryEventMetrics,
} from '../observability/ports.js';
import { type SubscriptionLookup } from '../subscriptions.js';
import { HighWaterGate, type PauseReason } from './high-water.js';
import type { EventPublisher } from './publisher.js';
import type { ClaimedRow, RelayStore } from './relay-store.js';
import { assertValkeyPolicy, type ValkeyInspector } from './valkey.js';

export interface RelaySettings {
  readonly batchSize: number;
  readonly leaseSeconds: number;
  readonly pollIntervalMs: number;
  readonly publishTimeoutMs: number;
  readonly maxClaims: number;
  readonly queueWaitingLimit: number;
  readonly valkeyPolicyCheckIntervalMs: number;
}

export interface RelayDependencies {
  readonly settings: RelaySettings;
  readonly store: RelayStore;
  readonly publisher: EventPublisher;
  readonly inspector: ValkeyInspector;
  readonly signingKeys: EventSigningKeys;
  readonly subscriptions: SubscriptionLookup;
  readonly clock: Clock;
  readonly logger: EventLogger;
  readonly metrics?: EventMetrics;
  /** Unique per process instance. Defaults to host, pid and a random value. */
  readonly relayId?: string;
}

export type TickOutcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'paused'; readonly reason: PauseReason | 'valkey_policy' }
  | { readonly kind: 'lease_too_short'; readonly dropped: number }
  | {
      readonly kind: 'published';
      readonly claimed: number;
      readonly marked: number;
      /** The batch was full, so more rows are probably waiting: do not sleep. */
      readonly full: boolean;
      /** A transport failure stopped the batch early. */
      readonly transportFailed: boolean;
    };

/** Margin kept in hand before the lease runs out (ADR-0013 D2). */
export const LEASE_MARGIN_MS = 5_000;

/** `relay_id` is unique per process, never a fixed name, so one relay cannot mistake another's lease for its own. */
export function newRelayId(): string {
  return `${hostname()}-${String(process.pid)}-${randomUUID()}`;
}

/**
 * The relay (ADR-0013 D2): claims outbox rows under a lease, publishes them in `seq`
 * order to each subscribed consumer's queue, and marks only what Valkey confirmed.
 * It holds no database transaction while it talks to Valkey.
 */
export class EventRelay {
  readonly relayId: string;
  private readonly metrics: EventMetrics;
  private readonly gate: HighWaterGate;
  private policyViolation: string | undefined;
  private lastPolicyCheckAt: number | undefined;

  constructor(private readonly deps: RelayDependencies) {
    this.relayId = deps.relayId ?? newRelayId();
    this.metrics = deps.metrics ?? new InMemoryEventMetrics();
    this.gate = new HighWaterGate(deps.settings.queueWaitingLimit);
  }

  /** False after a run-time policy check found Valkey misconfigured (readiness goes red). */
  isReady(): boolean {
    return this.policyViolation === undefined;
  }

  /**
   * Start-up checks. Refuses (throws) when no signing key exists or Valkey is not
   * `noeviction` with a non-zero `maxmemory` (ADR-0013 D3, D12).
   */
  async start(): Promise<void> {
    await this.deps.signingKeys.activeKeyId();
    assertValkeyPolicy(await this.deps.inspector.memoryReport());
    this.lastPolicyCheckAt = this.deps.clock.now().getTime();
  }

  /** One claim, publish, mark cycle. Rejects on database or Valkey failure; the loop backs off. */
  async tick(): Promise<TickOutcome> {
    const memory = await this.checkValkey();
    if (this.policyViolation !== undefined) {
      this.metrics.gauge(EVENT_METRICS.relayPaused, 1, { reason: 'valkey_policy' });
      return { kind: 'paused', reason: 'valkey_policy' };
    }
    const paused = await this.evaluateHighWater(memory.usedMemoryBytes / memory.maxmemoryBytes);
    if (paused !== undefined) {
      return { kind: 'paused', reason: paused };
    }
    await this.quarantine();
    const outcome = await this.claimAndPublish();
    await this.recordBacklog();
    return outcome;
  }

  private async checkValkey(): Promise<{ usedMemoryBytes: number; maxmemoryBytes: number }> {
    const report = await this.deps.inspector.memoryReport();
    const now = this.deps.clock.now().getTime();
    const due =
      this.lastPolicyCheckAt === undefined ||
      now - this.lastPolicyCheckAt >= this.deps.settings.valkeyPolicyCheckIntervalMs;
    if (due) {
      this.lastPolicyCheckAt = now;
      try {
        assertValkeyPolicy(report);
        this.policyViolation = undefined;
      } catch (error) {
        this.policyViolation = error instanceof Error ? error.message : 'invalid Valkey policy';
        this.deps.logger.error({ code: 'VALKEY_POLICY_INVALID' }, this.policyViolation);
      }
    }
    return { usedMemoryBytes: report.usedMemoryBytes, maxmemoryBytes: report.maxmemoryBytes };
  }

  private async evaluateHighWater(memoryRatio: number): Promise<PauseReason | undefined> {
    const consumers = this.deps.subscriptions.allConsumers();
    const waiting = Object.values(await this.deps.inspector.waitingJobs(consumers));
    const reason = this.gate.evaluate({ memoryRatio, maxWaiting: Math.max(0, ...waiting) });
    this.metrics.gauge(EVENT_METRICS.valkeyMemoryRatio, memoryRatio);
    for (const label of ['memory', 'queue_depth'] as const) {
      this.metrics.gauge(EVENT_METRICS.relayPaused, reason === label ? 1 : 0, { reason: label });
    }
    if (reason !== undefined) {
      this.deps.logger.warn({ reason, memoryRatio }, 'relay paused: Valkey high-water mark');
    }
    return reason;
  }

  private async quarantine(): Promise<void> {
    const count = await this.deps.store.quarantinePoison(this.deps.settings.maxClaims);
    if (count > 0) {
      this.deps.logger.error({ count, code: 'OUTBOX_ROW_QUARANTINED' }, 'outbox rows quarantined');
    }
  }

  private async claimAndPublish(): Promise<TickOutcome> {
    const { settings, store, clock } = this.deps;
    const claimedAt = clock.now().getTime();
    const claim = await store.claim(this.relayId, settings.leaseSeconds, settings.batchSize);
    if (claim.rows.length === 0) {
      return { kind: 'idle' };
    }
    const ids = claim.rows.map((row) => row.id);
    const remainingMs = claim.leaseRemainingMs - (clock.now().getTime() - claimedAt);
    if (remainingMs < settings.publishTimeoutMs + LEASE_MARGIN_MS) {
      await store.releaseClaims(this.relayId, ids, true);
      this.deps.logger.warn({ batch: ids.length, remainingMs }, 'lease too short: batch dropped');
      return { kind: 'lease_too_short', dropped: ids.length };
    }
    const result = await this.publishRows(
      [...claim.rows].sort((left, right) => left.seq - right.seq),
    );
    const marked = await store.markPublished(this.relayId, result.confirmed);
    if (marked < result.confirmed.length) {
      this.deps.logger.warn(
        { confirmed: result.confirmed.length, marked },
        'some rows were no longer leased by this relay when marking',
      );
    }
    if (result.unconfirmed.length > 0) {
      await store.releaseClaims(this.relayId, result.unconfirmed, true);
    }
    this.metrics.gauge(
      EVENT_METRICS.relayLastSuccessTimestampSeconds,
      clock.now().getTime() / 1_000,
    );
    return {
      kind: 'published',
      claimed: claim.rows.length,
      marked,
      full: claim.rows.length >= settings.batchSize,
      transportFailed: result.transportFailed,
    };
  }

  /**
   * Publishes in `seq` order. A signing failure makes that row poison: it stays
   * claimed (its claim count rises toward quarantine) and the batch goes on. A
   * transport failure stops the batch: later rows must not overtake the failed one.
   */
  private async publishRows(rows: readonly ClaimedRow[]): Promise<{
    confirmed: string[];
    unconfirmed: string[];
    transportFailed: boolean;
  }> {
    const confirmed: string[] = [];
    const unconfirmed: string[] = [];
    let transportFailed = false;
    for (const row of rows) {
      if (transportFailed) {
        unconfirmed.push(row.id);
        continue;
      }
      const consumers = this.deps.subscriptions.consumersFor(row.eventType);
      const envelopes = await this.signFor(row, consumers);
      if (envelopes === undefined) {
        continue;
      }
      try {
        for (const envelope of envelopes) {
          await this.withTimeout(this.deps.publisher.publish(envelope.consumer, envelope));
        }
      } catch (error) {
        transportFailed = true;
        unconfirmed.push(row.id);
        this.metrics.increment(EVENT_METRICS.relayBatchFailuresTotal);
        this.deps.logger.error(
          { code: 'VALKEY_UNAVAILABLE', cause: errorName(error) },
          'publish failed; the batch stops and the rows are released',
        );
        continue;
      }
      confirmed.push(row.id);
      this.metrics.increment(
        envelopes.length === 0 ? EVENT_METRICS.unsubscribedTotal : EVENT_METRICS.publishedTotal,
      );
    }
    return { confirmed, unconfirmed, transportFailed };
  }

  private async signFor(
    row: ClaimedRow,
    consumers: readonly string[],
  ): Promise<EventEnvelope[] | undefined> {
    try {
      return await Promise.all(
        consumers.map((consumer) =>
          signEnvelope(
            {
              eventId: row.id,
              eventType: row.eventType,
              consumer,
              tenantId: row.tenantId,
              projectId: row.projectId,
              aggregateType: row.aggregateType,
              aggregateId: row.aggregateId,
              aggregateVersion: row.aggregateVersion,
              occurredAt: row.occurredAt.toISOString(),
              correlationId: row.correlationId,
              causationId: row.causationId,
              traceparent: row.traceparent,
              tracestate: row.tracestate,
              actor: { type: row.actorType, id: row.actorId },
              rulePackVersion: row.rulePackVersion,
              payload: row.payload,
            },
            this.deps.signingKeys,
          ),
        ),
      );
    } catch (error) {
      this.deps.logger.error(
        {
          eventId: row.id,
          eventType: row.eventType,
          code: 'ENVELOPE_SIGN_FAILED',
          cause: errorName(error),
        },
        'row cannot be signed; it stays claimed and will be quarantined',
      );
      return undefined;
    }
  }

  private async withTimeout(work: Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('publish timed out'));
      }, this.deps.settings.publishTimeoutMs);
    });
    try {
      await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async recordBacklog(): Promise<void> {
    const backlog = await this.deps.store.backlog();
    this.metrics.gauge(EVENT_METRICS.outboxUnpublishedTotal, backlog.unpublished);
    this.metrics.gauge(EVENT_METRICS.outboxQuarantinedTotal, backlog.quarantined);
    this.metrics.gauge(
      EVENT_METRICS.relayOldestUnpublishedAgeSeconds,
      backlog.oldestUnpublishedAgeSeconds,
    );
  }
}

/** Only the error's class name goes in a log field: messages can echo payload or connection details. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

/** Exponential backoff with full jitter: 1 s doubling to a 30 s cap (ADR-0013 D2). */
export function backoffMs(attempt: number, random: () => number): number {
  const ceiling = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
}

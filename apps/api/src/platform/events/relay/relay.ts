import type { EventEnvelope } from '@pm/contracts';
import type { Clock } from '../clock.js';
import { signEnvelope } from '../envelope.js';
import { envelopeFields } from './envelope-fields.js';
import type { EventSigningKeys } from '../key-port.js';
import {
  EVENT_METRICS,
  type EventLogger,
  type EventMetrics,
  InMemoryEventMetrics,
} from '../observability/ports.js';
import { queueNameFor, type SubscriptionLookup } from '../subscriptions.js';
import { HighWaterGate, type PauseReason } from './high-water.js';
import type { EventPublisher } from './publisher.js';
import { classifyPublishError, PublishTimeoutError } from './publish-errors.js';
import { newRelayId } from './relay-id.js';
import type { QueueStatsReader } from './queue-stats.js';
import type { ClaimedRow, RelayStore } from './relay-store.js';
import { assertValkeyPolicy, type ValkeyInspector } from './valkey.js';

export interface RelaySettings {
  readonly batchSize: number;
  readonly leaseSeconds: number;
  readonly pollIntervalMs: number;
  readonly publishTimeoutMs: number;
  readonly maxClaims: number;
  /** Consecutive refunded transport failures on one row after which a failure counts as a claim again (default 20). */
  readonly maxRefundedFailures: number;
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
  /** For the queue metrics; absent, none are recorded. */
  readonly queueStats?: QueueStatsReader;
  /** The retention purge (ADR-0013 D7). It runs at the start of every tick and reports itself. */
  readonly purge?: { runIfDue(): Promise<void> };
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

/** The queues are read for metrics at most this often: the tick runs far more often. */
export const QUEUE_STATS_INTERVAL_MS = 5_000;

/** Margin kept in hand before the lease runs out (ADR-0013 D2). */
export const LEASE_MARGIN_MS = 5_000;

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
  private refundStreak: { rowId: string; count: number } | undefined;
  private lastQueueStatsAt: number | undefined;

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

  /**
   * One claim, publish, mark cycle. Rejects on database or Valkey failure; the loop backs off.
   * The backlog and the queue gauges are recorded however the cycle ends, so a paused or cut-off
   * relay still shows the backlog growing.
   */
  async tick(): Promise<TickOutcome> {
    await this.purge();
    try {
      return await this.cycle();
    } finally {
      await this.recordBacklog();
      await this.recordQueueStats();
    }
  }

  private async cycle(): Promise<TickOutcome> {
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
    return this.claimAndPublish();
  }

  /** A purge that fails never stops publishing. */
  private async purge(): Promise<void> {
    try {
      await this.deps.purge?.runIfDue();
    } catch (error) {
      this.deps.logger.error(
        { code: 'RETENTION_PURGE_FAILED', cause: errorName(error) },
        'retention purge failed',
      );
    }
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
    if (result.failedRow !== undefined) {
      await store.releaseClaims(this.relayId, [result.failedRow.id], result.failedRow.refund);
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
   * Publishes in `seq` order. A row that cannot be signed, or whose publish fails
   * permanently, stays claimed (its claim count rises toward quarantine) and the
   * batch goes on. A transport failure stops the batch: later rows must not overtake
   * the failed one, and they are released with their attempt refunded because they
   * were never tried. See `publish-errors.ts` for the classification.
   */
  private async publishRows(rows: readonly ClaimedRow[]): Promise<{
    confirmed: string[];
    unconfirmed: string[];
    failedRow: { id: string; refund: boolean } | undefined;
    transportFailed: boolean;
  }> {
    const confirmed: string[] = [];
    const unconfirmed: string[] = [];
    let failedRow: { id: string; refund: boolean } | undefined;
    for (const row of rows) {
      if (failedRow !== undefined) {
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
        failedRow = this.onPublishFailure(row, error);
        continue;
      }
      if (this.refundStreak?.rowId === row.id) {
        this.refundStreak = undefined;
      }
      confirmed.push(row.id);
      this.metrics.increment(
        envelopes.length === 0 ? EVENT_METRICS.unsubscribedTotal : EVENT_METRICS.publishedTotal,
      );
    }
    return { confirmed, unconfirmed, failedRow, transportFailed: failedRow !== undefined };
  }

  /**
   * The row to release (with its refund decision) after a transport failure, or
   * `undefined` for a permanent one, which leaves the row claimed. After
   * `maxRefundedFailures` refunded failures in a row on one row a failure counts as a
   * claim, so even a misclassified error ends in quarantine. The streak is in memory
   * and per relay process: it resets on restart, and with N relays the effective limit
   * is up to N times the setting. A long READONLY or OOM state (INFO works, publish
   * fails) can therefore quarantine a healthy row after about `maxRefundedFailures` plus
   * `maxClaims` failures (roughly 13 minutes at the 30 s backoff cap); an operator
   * releases it with `processes/dead-letters.ts quarantine-release`.
   */
  private onPublishFailure(
    row: ClaimedRow,
    error: unknown,
  ): { id: string; refund: boolean } | undefined {
    const failureClass = classifyPublishError(error);
    this.metrics.increment(EVENT_METRICS.relayBatchFailuresTotal, { reason: failureClass });
    if (failureClass === 'permanent') {
      this.deps.logger.error(
        {
          eventId: row.id,
          eventType: row.eventType,
          code: 'PUBLISH_FAILED_PERMANENT',
          cause: errorName(error),
        },
        'publish failed permanently; the row stays claimed and will be quarantined',
      );
      return undefined;
    }
    const streak = this.refundStreak?.rowId === row.id ? this.refundStreak.count + 1 : 1;
    this.refundStreak = { rowId: row.id, count: streak };
    const refund = streak <= this.deps.settings.maxRefundedFailures;
    this.deps.logger.error(
      { code: 'VALKEY_UNAVAILABLE', cause: errorName(error), streak, refund },
      'publish failed; the batch stops and the rows are released',
    );
    return { id: row.id, refund };
  }

  private async signFor(
    row: ClaimedRow,
    consumers: readonly string[],
  ): Promise<EventEnvelope[] | undefined> {
    try {
      return await Promise.all(
        consumers.map((consumer) =>
          signEnvelope(envelopeFields(row, consumer), this.deps.signingKeys),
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
        reject(new PublishTimeoutError());
      }, this.deps.settings.publishTimeoutMs);
    });
    try {
      await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Never rejects: it runs after a cycle that may have failed, and must not hide why. */
  private async recordBacklog(): Promise<void> {
    try {
      const backlog = await this.deps.store.backlog();
      this.metrics.gauge(EVENT_METRICS.outboxUnpublishedTotal, backlog.unpublished);
      this.metrics.gauge(EVENT_METRICS.outboxQuarantinedTotal, backlog.quarantined);
      this.metrics.gauge(
        EVENT_METRICS.relayOldestUnpublishedAgeSeconds,
        backlog.oldestUnpublishedAgeSeconds,
      );
    } catch (error) {
      this.deps.logger.warn(
        { code: 'BACKLOG_READ_FAILED', cause: errorName(error) },
        'outbox backlog could not be read',
      );
    }
  }

  private async recordQueueStats(): Promise<void> {
    const { queueStats, clock, subscriptions } = this.deps;
    const now = clock.now().getTime();
    const tooSoon =
      this.lastQueueStatsAt !== undefined && now - this.lastQueueStatsAt < QUEUE_STATS_INTERVAL_MS;
    if (queueStats === undefined || tooSoon) {
      return;
    }
    this.lastQueueStatsAt = now;
    try {
      const stats = await queueStats.queueStats(subscriptions.allConsumers());
      for (const [consumer, { oldestWaitingAtMs, ...counts }] of Object.entries(stats)) {
        const queue = queueNameFor(consumer);
        for (const [state, count] of Object.entries(counts)) {
          this.metrics.gauge(EVENT_METRICS.queueJobCount, count, { queue, state });
        }
        const age = oldestWaitingAtMs === undefined ? 0 : Math.max(0, now - oldestWaitingAtMs);
        this.metrics.gauge(EVENT_METRICS.queueOldestWaitingAgeSeconds, age / 1_000, { consumer });
      }
    } catch (error) {
      this.deps.logger.warn(
        { code: 'QUEUE_STATS_FAILED', cause: errorName(error) },
        'queue counts could not be read',
      );
    }
  }
}

/** Only the error's class name goes in a log field: messages can echo payload or connection details. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

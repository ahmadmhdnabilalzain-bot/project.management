/**
 * Sends past outbox events again to ONE consumer (ADR-0013 D5 and Amendment 3): after Valkey lost
 * its data, or for a consumer a release added. It signs with the relay's key and publishes to the
 * named consumer's queue only. The consumer's inbox, or the job row of a consumer whose effect is
 * outside the database, drops what it already handled, so running it twice has one effect.
 *
 * Nothing is sent without `execute`, and nothing is sent for a tenant before the run is in that
 * tenant's audit log. The audit log holds no free text, so the reason is one of a closed list.
 */
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { AuditWriter } from '../../audit/audit-writer.js';
import type { ConsumerDefinition } from '../consumers/define-consumer.js';
import { signEnvelope } from '../envelope.js';
import type { EventSigningKeys } from '../key-port.js';
import type { EventLogger } from '../observability/ports.js';
import { envelopeFields } from '../relay/envelope-fields.js';
import { HighWaterGate } from '../relay/high-water.js';
import type { BullmqEventTransport } from '../relay/publisher.js';
import { assertValkeyPolicy } from '../relay/valkey.js';
import type { OutboxWindow, OutboxWindowReader } from './outbox-window.js';

export const REPUBLISH_REASONS = [
  'consumer-added',
  'queue-data-lost',
  'rollback',
  'handler-fixed',
] as const;
export type RepublishReason = (typeof REPUBLISH_REASONS)[number];

const PAGE_SIZE = 200;
const DEFAULT_ROOM_POLL_MS = 1_000;
const DEFAULT_ROOM_TIMEOUT_MS = 600_000;
const DEFAULT_PUBLISH_TIMEOUT_MS = 5_000;

export interface RepublishRequest {
  readonly consumer: ConsumerDefinition;
  readonly since: Date;
  /** Defaults to the database's time when the run starts. */
  readonly until?: Date;
  /** `undefined` counts and changes nothing. */
  readonly execute: { readonly reason: RepublishReason } | undefined;
}

export interface RepublishDependencies {
  readonly outbox: Pick<OutboxWindowReader, 'now' | 'count' | 'page'>;
  readonly transport: Pick<
    BullmqEventTransport,
    'publish' | 'jobState' | 'memoryReport' | 'waitingJobs'
  >;
  readonly signingKeys: EventSigningKeys;
  /** The application's login, for the audit log. */
  readonly database: {
    withTenant<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T>;
  };
  readonly audit?: Pick<AuditWriter, 'record'>;
  readonly logger: EventLogger;
  readonly queueWaitingLimit: number;
  readonly publishTimeoutMs?: number;
  readonly roomPollMs?: number;
  readonly roomTimeoutMs?: number;
}

export interface RepublishReport {
  readonly consumer: string;
  readonly since: string;
  readonly until: string;
  readonly executed: boolean;
  readonly tenants: number;
  readonly eligible: number;
  readonly tooOld: number;
  readonly quarantined: number;
  /** Jobs added to the consumer's queue. */
  readonly sent: number;
  /** The queue still held the job (waiting, running or just completed): left as it is. */
  readonly alreadyQueued: number;
  /** The job is in the consumer's failed set: this command does not move it. */
  readonly failedInQueue: number;
}

/** The queue stayed over its limit, or Valkey over its memory mark, for too long. */
export class RepublishStalledError extends Error {
  readonly code = 'REPUBLISH_NO_ROOM';

  constructor(
    readonly sent: number,
    reason: string,
  ) {
    super(
      `Stopped after ${String(sent)} jobs: no room (${reason}). Let the worker drain, then run ` +
        'the same command again.',
    );
    this.name = 'RepublishStalledError';
  }
}

/** The action of the audit event, such as `events.republish.consumer_added.documents.index`. */
export function auditAction(reason: RepublishReason, consumer: string): string {
  return `events.republish.${reason}.${consumer}`.replaceAll('-', '_');
}

export async function republishEvents(
  deps: RepublishDependencies,
  request: RepublishRequest,
): Promise<RepublishReport> {
  const { consumer, since, execute } = request;
  const until = request.until ?? (await deps.outbox.now());
  if (!(since < until)) {
    throw new RangeError('"since" must be before "until".');
  }
  const window: OutboxWindow = { eventTypes: consumer.subscribes, since, until };
  const counts = await deps.outbox.count(window);
  const total = (field: 'eligible' | 'tooOld' | 'quarantined') =>
    counts.reduce((sum, tenant) => sum + tenant[field], 0);
  const planned = {
    consumer: consumer.name,
    since: since.toISOString(),
    until: until.toISOString(),
    executed: execute !== undefined,
    tenants: counts.filter((tenant) => tenant.eligible > 0).length,
    eligible: total('eligible'),
    tooOld: total('tooOld'),
    quarantined: total('quarantined'),
  };
  const nothing = { sent: 0, alreadyQueued: 0, failedInQueue: 0 };
  if (execute === undefined || planned.eligible === 0) {
    return { ...planned, ...nothing };
  }

  // Before the audit event, so a run that cannot send anything leaves none.
  assertValkeyPolicy(await deps.transport.memoryReport());
  const tenantIds = counts.filter((tenant) => tenant.eligible > 0).map((t) => t.tenantId);
  const audit = deps.audit ?? new AuditWriter();
  for (const tenant of counts.filter((entry) => entry.eligible > 0)) {
    await deps.database.withTenant(tenant.tenantId, async (tx) => {
      await audit.record(tx, {
        actorType: 'system',
        action: auditAction(execute.reason, consumer.name),
        after: { ...planned, eligible: tenant.eligible, reason: execute.reason },
      });
    });
  }
  deps.logger.info({ ...planned, reason: execute.reason }, 'republish started');
  return { ...planned, ...(await send(deps, window, consumer.name, tenantIds)) };
}

async function send(
  deps: RepublishDependencies,
  window: OutboxWindow,
  consumer: string,
  tenantIds: readonly string[],
): Promise<Pick<RepublishReport, 'sent' | 'alreadyQueued' | 'failedInQueue'>> {
  const gate = new HighWaterGate(deps.queueWaitingLimit);
  const totals = { sent: 0, alreadyQueued: 0, failedInQueue: 0 };
  let afterSeq = 0;
  for (;;) {
    await waitForRoom(deps, gate, consumer, totals.sent);
    const rows = await deps.outbox.page(window, tenantIds, afterSeq, PAGE_SIZE);
    for (const row of rows) {
      const state = await deps.transport.jobState(consumer, row.id);
      if (state === 'failed') {
        totals.failedInQueue += 1;
      } else if (state !== 'unknown') {
        totals.alreadyQueued += 1;
      } else {
        const envelope = await signEnvelope(envelopeFields(row, consumer), deps.signingKeys);
        await withTimeout(
          deps.publishTimeoutMs ?? DEFAULT_PUBLISH_TIMEOUT_MS,
          deps.transport.publish(consumer, envelope),
        );
        totals.sent += 1;
      }
      afterSeq = row.seq;
    }
    if (rows.length < PAGE_SIZE) {
      return totals;
    }
    deps.logger.info({ consumer, ...totals }, 'republish progress');
  }
}

/** The relay's own high-water mark: a backlog must wait in PostgreSQL, not fill Valkey. */
async function waitForRoom(
  deps: RepublishDependencies,
  gate: HighWaterGate,
  consumer: string,
  sent: number,
): Promise<void> {
  const deadline = Date.now() + (deps.roomTimeoutMs ?? DEFAULT_ROOM_TIMEOUT_MS);
  for (;;) {
    const { usedMemoryBytes, maxmemoryBytes } = await deps.transport.memoryReport();
    const waiting = await deps.transport.waitingJobs([consumer]);
    const paused = gate.evaluate({
      memoryRatio: usedMemoryBytes / maxmemoryBytes,
      maxWaiting: waiting[consumer] ?? 0,
    });
    if (paused === undefined) {
      return;
    }
    if (Date.now() >= deadline) {
      throw new RepublishStalledError(sent, paused);
    }
    await new Promise((resolve) => setTimeout(resolve, deps.roomPollMs ?? DEFAULT_ROOM_POLL_MS));
  }
}

async function withTimeout(ms: number, work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Valkey did not take the job within ${String(ms)} ms`));
    }, ms);
  });
  try {
    await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

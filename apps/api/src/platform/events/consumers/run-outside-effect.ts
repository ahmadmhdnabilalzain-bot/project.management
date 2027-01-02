import { eq } from 'drizzle-orm';
import { tenants } from '../../database/schema/index.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { EventLogger } from '../observability/ports.js';
import {
  classifyEffectFailure,
  type EffectVerdict,
  DeliveryDeferred,
  EffectDeliveryError,
  EffectFailure,
} from './effect-failure.js';
import { classifyFailure } from './error-sanitiser.js';
import { EVENT_ERROR_CODES } from '../errors.js';
import type { ConsumedEvent, HandlerContext } from './handler.js';
import type { JobEnd, JobLease } from './leased-job-store.js';
import type { OutsideEffectConsumerDefinition } from './outside-effect.js';

/** Added to a deferral so the lease has really run out when the delivery returns. */
const DEFERRAL_MARGIN_MS = 250;
const LEASE_EXPIRED = 'LEASE_EXPIRED';
const JOB_NOT_FOUND = 'JOB_NOT_FOUND';
const JOB_NOT_CLAIMABLE = 'JOB_NOT_CLAIMABLE';
const EFFECT_TIMEOUT = 'EFFECT_TIMEOUT';
/** The codes the runner itself writes on a job, beside those the effect throws. */
export const RUNNER_JOB_CODES = [LEASE_EXPIRED, EFFECT_TIMEOUT] as const;

type EffectOutcome = 'applied' | 'duplicate' | 'tenant_gone';

export interface OutsideEffectDelivery {
  readonly event: ConsumedEvent;
  readonly attempt: number;
  /** A short transaction in the event's tenant (and project, when the consumer is bound to it). */
  readonly transaction: <T>(fn: (tx: TenantTransaction) => Promise<T>) => Promise<T>;
  readonly emitIn: (tx: TenantTransaction) => HandlerContext['emit'];
  readonly logger: EventLogger;
}

/**
 * Claim, effect, record: two short transactions around work that holds no connection.
 * `applied` means this delivery recorded the result; `duplicate` that the job is finished or
 * the lease is no longer this delivery's; `tenant_gone` that there is no tenant to work for.
 */
export async function runOutsideEffect(
  consumer: OutsideEffectConsumerDefinition,
  delivery: OutsideEffectDelivery,
): Promise<EffectOutcome> {
  const lease = { jobId: consumer.jobId(delivery.event), token: crypto.randomUUID() };
  const unclaimed = await claim(consumer, delivery, lease);
  if (unclaimed !== undefined) {
    return unclaimed;
  }
  try {
    return await runClaimed(consumer, delivery, lease);
  } catch (error) {
    return settleFailure(consumer, delivery, lease, error);
  }
}

/**
 * `undefined` once the lease is this delivery's, otherwise the outcome that needs no work.
 * Throws when this delivery must not run the job now.
 */
async function claim(
  consumer: OutsideEffectConsumerDefinition,
  { event, transaction, logger }: OutsideEffectDelivery,
  lease: JobLease,
): Promise<'duplicate' | 'tenant_gone' | undefined> {
  const claimed = await transaction(async (tx) => {
    const result = await consumer.jobs.claim(tx, { ...lease, leaseMs: consumer.leaseMs });
    if (result.status === 'missing' && !(await tenantExists(tx, event.envelope.tenantId))) {
      return { status: 'tenant_gone' as const };
    }
    if (result.status !== 'claimed' || result.expiredLeases < consumer.maxExpiredLeases) {
      return result;
    }
    await consumer.jobs.finish(tx, lease, { status: 'failed', code: LEASE_EXPIRED });
    return { status: 'exhausted' as const };
  });
  switch (claimed.status) {
    case 'claimed':
      return undefined;
    case 'finished':
      return 'duplicate';
    case 'tenant_gone':
      logger.warn(
        {
          service: 'worker',
          consumer: consumer.name,
          code: EVENT_ERROR_CODES.tenantGone,
          eventId: event.envelope.eventId,
          tenantId: event.envelope.tenantId,
          correlationId: event.envelope.correlationId,
        },
        'tenant no longer exists; the event is acknowledged and dropped',
      );
      return 'tenant_gone';
    case 'held':
      throw new DeliveryDeferred(claimed.retryInMs + DEFERRAL_MARGIN_MS);
    case 'missing':
      // The producer writes the job with its event, so this is a wrong scope or a wrong id.
      // Acknowledging it would drop the work without a trace.
      throw new EffectDeliveryError(EVENT_ERROR_CODES.handlerNonRetryable, JOB_NOT_FOUND);
    case 'unclaimable':
      throw new EffectDeliveryError(EVENT_ERROR_CODES.handlerNonRetryable, JOB_NOT_CLAIMABLE);
    case 'exhausted':
      throw new EffectDeliveryError(EVENT_ERROR_CODES.handlerNonRetryable, LEASE_EXPIRED);
  }
}

/** Row security shows a transaction its own tenant only, so no row means it was deleted. */
async function tenantExists(tx: TenantTransaction, tenantId: string): Promise<boolean> {
  const found = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId));
  return found.length > 0;
}

async function runClaimed(
  consumer: OutsideEffectConsumerDefinition,
  delivery: OutsideEffectDelivery,
  lease: JobLease,
): Promise<EffectOutcome> {
  const { event, transaction, emitIn } = delivery;
  const { jobId } = lease;
  const input = await transaction((tx) => consumer.prepare({ tx, event, jobId }));
  const effectId = `${consumer.name}:${jobId}`;
  const result = await withTimeout(consumer.timeoutMs, (signal) =>
    consumer.effect({ input, effectId, signal }),
  );
  const recorded = await transaction(async (tx) => {
    // The status goes first: its row lock keeps a takeover out until this commits.
    if (!(await consumer.jobs.finish(tx, lease, { status: 'succeeded' }))) {
      return false;
    }
    await consumer.record({ tx, event, jobId, result, emit: emitIn(tx) });
    return true;
  });
  if (!recorded) {
    logSuperseded(consumer, delivery, lease);
  }
  return recorded ? 'applied' : 'duplicate';
}

/**
 * Records a failure on the job, then throws it for the queue to retry or dead-letter. Only a
 * permanent failure ends the job: a transient one leaves it `queued` even on the last attempt,
 * so that requeueing the dead letter after an outage resumes it. A consumer with `onLastAttempt`
 * asks for the opposite.
 */
async function settleFailure(
  consumer: OutsideEffectConsumerDefinition,
  delivery: OutsideEffectDelivery,
  lease: JobLease,
  error: unknown,
): Promise<'duplicate'> {
  const verdict = verdictOf(consumer, delivery, error);
  const end: JobEnd = {
    status: verdict.retryable ? 'queued' : 'failed',
    code: verdict.code,
    ...(verdict.detail === undefined ? {} : { detail: verdict.detail }),
  };
  let held: boolean;
  try {
    held = await delivery.transaction((tx) => consumer.jobs.finish(tx, lease, end));
  } catch (recordingError) {
    // The lease stays and runs out by itself, so the retry can still take the job over.
    throw new EffectDeliveryError(classifyFailure(recordingError), verdict.code, recordingError);
  }
  if (!held) {
    logSuperseded(consumer, delivery, lease, verdict.code);
    return 'duplicate';
  }
  throw EffectDeliveryError.of(verdict, error);
}

function verdictOf(
  { onLastAttempt, maxAttempts }: OutsideEffectConsumerDefinition,
  { attempt }: OutsideEffectDelivery,
  error: unknown,
): EffectVerdict {
  const verdict = classifyEffectFailure(error);
  if (onLastAttempt === undefined || !verdict.retryable || attempt < maxAttempts) return verdict;
  const code = error instanceof EffectFailure ? verdict.code : onLastAttempt.failAs;
  return { ...verdict, code, retryable: false };
}

/** Races the effect against its timeout, so one that ignores the signal cannot hold the worker. */
async function withTimeout<T>(
  timeoutMs: number,
  effect: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timeout = new EffectFailure(EFFECT_TIMEOUT, { retryable: true });
  // Listens before the effect does, so the timeout wins over whatever the effect rejects with.
  const aborted = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => {
      reject(timeout);
    });
  });
  const timer = setTimeout(() => {
    controller.abort(timeout);
  }, timeoutMs);
  try {
    return await Promise.race([aborted, effect(controller.signal)]);
  } finally {
    clearTimeout(timer);
  }
}

function logSuperseded(
  consumer: OutsideEffectConsumerDefinition,
  { event, logger }: OutsideEffectDelivery,
  { jobId }: JobLease,
  effectCode?: string,
): void {
  logger.warn(
    {
      service: 'worker',
      consumer: consumer.name,
      eventId: event.envelope.eventId,
      jobId,
      ...(effectCode === undefined ? {} : { effectCode }),
    },
    'the lease is no longer held (taken over, or the record committed and its reply was lost): nothing more is recorded',
  );
}

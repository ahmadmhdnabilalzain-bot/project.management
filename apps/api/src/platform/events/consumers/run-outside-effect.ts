import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { EventLogger } from '../observability/ports.js';
import {
  classifyEffectFailure,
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
const EFFECT_TIMEOUT = 'EFFECT_TIMEOUT';

export interface OutsideEffectDelivery {
  readonly event: ConsumedEvent;
  /** A short transaction in the event's tenant (and project, when the consumer is bound to it). */
  readonly transaction: <T>(fn: (tx: TenantTransaction) => Promise<T>) => Promise<T>;
  readonly emitIn: (tx: TenantTransaction) => HandlerContext['emit'];
  readonly attempt: number | undefined;
  readonly logger: EventLogger;
}

/**
 * Claim, effect, record: two short transactions around work that holds no connection.
 * `applied` means this delivery recorded the result; `duplicate` that the job is finished or
 * another delivery took it over.
 */
export async function runOutsideEffect(
  consumer: OutsideEffectConsumerDefinition,
  delivery: OutsideEffectDelivery,
): Promise<'applied' | 'duplicate'> {
  const lease = { jobId: consumer.jobId(delivery.event), token: crypto.randomUUID() };
  if (!(await claim(consumer, delivery, lease))) {
    return 'duplicate';
  }
  try {
    return await runClaimed(consumer, delivery, lease);
  } catch (error) {
    return settleFailure(consumer, delivery, lease, error);
  }
}

/** `false` when the job is finished already. Throws when this delivery must not run it now. */
async function claim(
  consumer: OutsideEffectConsumerDefinition,
  { transaction }: OutsideEffectDelivery,
  lease: JobLease,
): Promise<boolean> {
  const claimed = await transaction(async (tx) => {
    const result = await consumer.jobs.claim(tx, { ...lease, leaseMs: consumer.leaseMs });
    if (result.status !== 'claimed' || result.expiredLeases < consumer.maxExpiredLeases) {
      return result;
    }
    await consumer.jobs.finish(tx, lease, { status: 'failed', code: LEASE_EXPIRED });
    return { status: 'exhausted' as const };
  });
  switch (claimed.status) {
    case 'claimed':
      return true;
    case 'finished':
      return false;
    case 'missing':
      // The producer writes the job with its event, so this is a wrong scope or a wrong id.
      // Acknowledging it would drop the work without a trace.
      throw new EffectDeliveryError(EVENT_ERROR_CODES.handlerNonRetryable, JOB_NOT_FOUND);
    case 'held':
      throw new DeliveryDeferred(claimed.retryInMs + DEFERRAL_MARGIN_MS);
    case 'exhausted':
      throw new EffectDeliveryError(EVENT_ERROR_CODES.handlerNonRetryable, LEASE_EXPIRED);
  }
}

async function runClaimed(
  consumer: OutsideEffectConsumerDefinition,
  delivery: OutsideEffectDelivery,
  lease: JobLease,
): Promise<'applied' | 'duplicate'> {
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

/** Records a failure on the job, then throws it for the queue to retry or dead-letter. */
async function settleFailure(
  consumer: OutsideEffectConsumerDefinition,
  delivery: OutsideEffectDelivery,
  lease: JobLease,
  error: unknown,
): Promise<'duplicate'> {
  const verdict = classifyEffectFailure(error);
  const lastAttempt = delivery.attempt !== undefined && delivery.attempt >= consumer.maxAttempts;
  const end: JobEnd = {
    status: !verdict.retryable || lastAttempt ? 'failed' : 'queued',
    code: verdict.code,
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
    'the lease was taken over: this delivery records nothing',
  );
}

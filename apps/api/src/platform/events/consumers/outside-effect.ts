import type { TenantTransaction } from '../../database/tenant-transaction.js';
import {
  declareSubscriber,
  type DefineConsumerOptions,
  type SubscriberDefinition,
  type SubscriberSpec,
} from './define-consumer.js';
import type { ConsumedEvent, HandlerContext } from './handler.js';
import type { LeasedJobStore } from './leased-job-store.js';

const DEFAULT_MAX_EXPIRED_LEASES = 3;
/** The longest delay a Node timer can hold. */
const MAX_DURATION_MS = 2 ** 31 - 1;

/** The company whose rights a job's transactions have. */
export interface DeliveryParty {
  readonly partyOrgId: string;
}

export interface JobContext {
  readonly tx: TenantTransaction;
  readonly event: ConsumedEvent;
  readonly jobId: string;
}

export interface EffectContext<TInput> {
  readonly input: TInput;
  /**
   * The same for every run of one job. Pass it on (an idempotency key, an object key, a message
   * id): the effect happens AT LEAST once. A run whose record is lost, because the process died
   * or its lease was taken over, is run again.
   */
  readonly effectId: string;
  /**
   * Aborted at the timeout. The effect MUST honour it, by passing it to every network call. The
   * delivery fails at the timeout either way, so an effect that ignores the signal keeps running
   * beside its own retry, and more effects run at once than `concurrency` allows.
   */
  readonly signal: AbortSignal;
}

export interface RecordContext<TResult> extends JobContext {
  readonly result: TResult;
  readonly emit: HandlerContext['emit'];
}

/**
 * The feature's part of an effect outside the database. Method syntax is deliberate: it lets a
 * consumer of any input and result sit in one registry.
 */
export interface OutsideEffect<TInput, TResult> {
  /**
   * For jobs on rows protected by grants: every transaction of a delivery is bound to this
   * company, so the job reads and writes what that company may and nothing else. Read from the
   * verified event; each subscribed event must be `projectBound`.
   */
  actingAs?(event: ConsumedEvent): DeliveryParty;
  /** Which job the event is about. The producer writes the job in the event's own transaction. */
  jobId(event: ConsumedEvent): string;
  /** A short transaction that reads what the effect needs. No network calls. */
  prepare(context: JobContext): Promise<TInput>;
  /** The network work. It runs with no transaction open and no pooled connection held. */
  effect(context: EffectContext<TInput>): Promise<TResult>;
  /**
   * Writes the result, its audit record and its events. It shares the transaction that marks the
   * job succeeded, and is not called when the lease is no longer this delivery's.
   */
  record(context: RecordContext<TResult>): Promise<void>;
}

export interface OutsideEffectSpec<TInput, TResult>
  extends SubscriberSpec, OutsideEffect<TInput, TResult> {
  readonly jobs: LeasedJobStore;
  readonly timeoutMs: number;
  /** Longer than `timeoutMs`, with room for the two short transactions around the effect. */
  readonly leaseMs: number;
  /** The job ends as failed when its lease has run out this many times. */
  readonly maxExpiredLeases?: number;
  /**
   * For a job that must not be left waiting once the queue gives up: whatever fails on the last
   * attempt ends it as failed, under the failure's own code or else `failAs`. Without it a
   * transient failure leaves the job `queued`, for a replay of the dead letter.
   */
  readonly onLastAttempt?: { readonly failAs: string };
}

export interface OutsideEffectConsumerDefinition
  extends SubscriberDefinition, OutsideEffect<unknown, unknown> {
  readonly kind: 'outside-effect';
  readonly jobs: LeasedJobStore;
  readonly timeoutMs: number;
  readonly leaseMs: number;
  readonly maxExpiredLeases: number;
  readonly onLastAttempt?: { readonly failAs: string };
  readonly needsSecondConnection: false;
}

/**
 * Declares a consumer whose work is outside the database. Its job row gives idempotency, so it
 * writes no inbox row. Misdeclaration throws at start-up, like `defineConsumer`.
 */
export function defineOutsideEffectConsumer<TInput, TResult>(
  spec: OutsideEffectSpec<TInput, TResult>,
  options: DefineConsumerOptions = {},
): OutsideEffectConsumerDefinition {
  const maxExpiredLeases = spec.maxExpiredLeases ?? DEFAULT_MAX_EXPIRED_LEASES;
  [spec.timeoutMs, spec.leaseMs, maxExpiredLeases].forEach((value) => {
    if (!Number.isInteger(value) || value < 1 || value > MAX_DURATION_MS) {
      throw new Error(
        `Consumer "${spec.name}" needs a positive whole number for its timeout, lease and expiries.`,
      );
    }
  });
  if (spec.leaseMs <= spec.timeoutMs) {
    throw new Error(
      `Consumer "${spec.name}" has a lease of ${String(spec.leaseMs)} ms, which must be longer ` +
        `than its effect timeout of ${String(spec.timeoutMs)} ms.`,
    );
  }
  const declared = declareSubscriber(spec, options);
  if (
    spec.actingAs !== undefined &&
    !declared.subscribes.every((type) => declared.projectBound.includes(type))
  ) {
    throw new Error(
      `Consumer "${spec.name}" acts for a company, so every event it subscribes to must be projectBound.`,
    );
  }
  return Object.freeze({
    ...declared,
    kind: 'outside-effect',
    maxExpiredLeases,
    needsSecondConnection: false,
  });
}

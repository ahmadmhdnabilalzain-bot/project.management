import { EVENT_CONTRACTS, type EventContract, type EventEnvelope } from '@pm/contracts';
import { runWithRequestContext } from '../../context/request-context.js';
import type { RequestScope } from '../../database/scope-transaction.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Clock } from '../clock.js';
import { verifyEnvelope } from '../envelope.js';
import { EVENT_ERROR_CODES, EventError } from '../errors.js';
import type { EventVerifyKeys } from '../key-port.js';
import { inboxEvent } from '../inbox.schema.js';
import {
  EVENT_METRICS,
  type EventLogger,
  type EventMetrics,
  InMemoryEventMetrics,
} from '../observability/ports.js';
import { Outbox } from '../outbox.js';
import type { ConsumerDefinition, TransactionalConsumerDefinition } from './define-consumer.js';
import { DeliveryDeferred, EffectDeliveryError } from './effect-failure.js';
import {
  classifyFailure,
  driverFacts,
  errorClassName,
  sanitiseFailure,
} from './error-sanitiser.js';
import type { ConsumedEvent, HandlerContext } from './handler.js';
import { runOutsideEffect } from './run-outside-effect.js';

/** What happened to a delivery that did not fail. A job that returns any of these is acknowledged. */
export type DeliveryOutcome = 'applied' | 'duplicate' | 'tenant_gone';

export interface ConsumerRuntime {
  readonly database: {
    withTenant<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T>;
    withScope<T>(scope: RequestScope, fn: (tx: TenantTransaction) => Promise<T>): Promise<T>;
  };
  readonly keys: EventVerifyKeys;
  readonly clock: Clock;
  readonly logger: EventLogger;
  readonly metrics?: EventMetrics;
  readonly outbox?: Outbox;
  readonly contracts?: readonly EventContract[];
}

/** What the queue worker knows about this delivery and the wrapper does not. */
export interface DeliveryContext {
  /** 1-based attempt number, logged as `attempt` (ADR-0013 D9). */
  readonly attempt?: number;
}

/** The inbox's own foreign key to `tenants`; a violation means the tenant no longer exists. */
const FOREIGN_KEY_VIOLATION = '23503';
const INBOX_TENANT_CONSTRAINT_PREFIX = 'inbox_event_tenant_id';

/**
 * Handles one delivery of one event for one consumer (ADR-0013 D4, D5). In order:
 * verify the envelope (signature, then target consumer, then age), check the event
 * type is one this consumer subscribed to and the payload meets its contract, bind
 * the tenant from the VERIFIED envelope, insert the inbox row, and run the handler in
 * that same transaction. A duplicate delivery does nothing. A handler error rolls back
 * the inbox row with the handler's changes. An outside-effect consumer is run by
 * `runOutsideEffect` instead, and may throw `DeliveryDeferred`, which is no failure.
 *
 * Returns the outcome of an acknowledged delivery. Throws only a sanitised
 * `EventError` whose message is its reason code: the original error, with its
 * cause chain, goes to the structured log and never to the queue. The queue worker
 * that calls this must itself return `undefined`, so no return value is stored.
 */
export async function runConsumerDelivery(
  runtime: ConsumerRuntime,
  consumer: ConsumerDefinition,
  raw: unknown,
  delivery: DeliveryContext = {},
): Promise<DeliveryOutcome> {
  const metrics = runtime.metrics ?? new InMemoryEventMetrics();
  const startedAt = runtime.clock.now().getTime();
  let envelope: EventEnvelope | undefined;
  try {
    envelope = await verifyEnvelope(raw, {
      consumer: consumer.name,
      keys: runtime.keys,
      clock: runtime.clock,
    });
    const event = checkContract(runtime, consumer, envelope);
    // The first attempt only: a later one measures the backoff, not the pipeline.
    if ((delivery.attempt ?? 1) === 1) {
      metrics.histogram(
        EVENT_METRICS.publishLatencySeconds,
        Math.max(0, startedAt - Date.parse(envelope.occurredAt)) / 1_000,
      );
    }
    const outcome = await deliver(runtime, consumer, event);
    recordDuration(runtime, metrics, consumer, startedAt);
    metrics.increment(EVENT_METRICS.consumerOutcomesTotal, {
      consumer: consumer.name,
      outcome,
    });
    return outcome;
  } catch (error) {
    if (error instanceof DeliveryDeferred) {
      runtime.logger.info(
        logFields(consumer, envelope, runtime.clock, startedAt, error.message, delivery),
        'another delivery holds the job; this one comes back later',
      );
      throw error;
    }
    recordDuration(runtime, metrics, consumer, startedAt);
    if (isTenantGone(error)) {
      metrics.increment(EVENT_METRICS.consumerOutcomesTotal, {
        consumer: consumer.name,
        outcome: 'tenant_gone',
      });
      runtime.logger.warn(
        logFields(
          consumer,
          envelope,
          runtime.clock,
          startedAt,
          EVENT_ERROR_CODES.tenantGone,
          delivery,
        ),
        'tenant no longer exists; the event is acknowledged and dropped',
      );
      return 'tenant_gone';
    }
    const code = classifyFailure(error);
    metrics.increment(EVENT_METRICS.consumerFailuresTotal, {
      consumer: consumer.name,
      event_type: envelope?.eventType ?? 'unknown',
      reason: code,
    });
    runtime.logger.error(
      {
        ...logFields(consumer, envelope, runtime.clock, startedAt, code, delivery),
        ...causeFields(error),
        ...driverFacts(error),
      },
      'event handling failed',
    );
    throw sanitiseFailure(code);
  }
}

function recordDuration(
  runtime: ConsumerRuntime,
  metrics: EventMetrics,
  consumer: ConsumerDefinition,
  startedAt: number,
): void {
  metrics.histogram(
    EVENT_METRICS.consumerDurationSeconds,
    (runtime.clock.now().getTime() - startedAt) / 1_000,
    { consumer: consumer.name },
  );
}

function checkContract(
  runtime: ConsumerRuntime,
  consumer: ConsumerDefinition,
  envelope: EventEnvelope,
): ConsumedEvent {
  const contract = (runtime.contracts ?? EVENT_CONTRACTS).find(
    (candidate) => candidate.type === envelope.eventType,
  );
  if (!consumer.subscribes.includes(envelope.eventType) || contract === undefined) {
    throw new EventError(EVENT_ERROR_CODES.unknownEventVersion);
  }
  const parsed = contract.payload.safeParse(envelope.payload);
  if (!parsed.success || contract.aggregateType !== envelope.aggregateType) {
    throw new EventError(EVENT_ERROR_CODES.eventContractInvalid, { cause: parsed.error });
  }
  return { envelope, payload: parsed.data };
}

async function deliver(
  runtime: ConsumerRuntime,
  consumer: ConsumerDefinition,
  event: ConsumedEvent,
): Promise<DeliveryOutcome> {
  const { envelope } = event;
  const outbox = runtime.outbox ?? new Outbox();
  const transaction = transactionFor(runtime, consumer, event);
  const emitIn =
    (tx: TenantTransaction): HandlerContext['emit'] =>
    (contract, input) =>
      outbox.emit(tx, contract, { ...input, causationId: envelope.eventId });
  return runWithRequestContext({ requestId: envelope.correlationId }, () =>
    consumer.kind === 'outside-effect'
      ? runOutsideEffect(consumer, { event, transaction, emitIn, logger: runtime.logger })
      : transaction((tx) => applyOnce(consumer, event, tx, emitIn(tx))),
  );
}

/** The inbox row and the handler's changes commit or roll back together. */
async function applyOnce(
  consumer: TransactionalConsumerDefinition,
  event: ConsumedEvent,
  tx: TenantTransaction,
  emit: HandlerContext['emit'],
): Promise<DeliveryOutcome> {
  const { envelope } = event;
  const inserted = await tx
    .insert(inboxEvent)
    .values({
      consumer: consumer.name,
      eventId: envelope.eventId,
      tenantId: envelope.tenantId,
      aggregateType: envelope.aggregateType,
      aggregateId: envelope.aggregateId,
      aggregateVersion: envelope.aggregateVersion,
      outcome: 'applied',
    })
    .onConflictDoNothing()
    .returning({ eventId: inboxEvent.eventId });
  if (inserted.length === 0) {
    return 'duplicate';
  }
  await consumer.handler({ tx, event, emit });
  return 'applied';
}

/**
 * The transaction a delivery runs in: the envelope's tenant, and its project too for an event
 * type the consumer declared `projectBound`. Both come from the verified envelope only.
 */
function transactionFor(
  runtime: ConsumerRuntime,
  consumer: ConsumerDefinition,
  event: ConsumedEvent,
): <T>(fn: (tx: TenantTransaction) => Promise<T>) => Promise<T> {
  const { tenantId, projectId, eventType } = event.envelope;
  // Both come from the signed, contract-checked event: never from a request.
  const party = consumer.kind === 'outside-effect' ? consumer.actingAs?.(event) : undefined;
  if (consumer.companyOnly.includes(eventType)) {
    // `actingAs` is required for these at start-up, so a company is always bound.
    return (fn) => runtime.database.withScope({ tenantId, ...party }, fn);
  }
  if (!consumer.projectBound.includes(eventType)) {
    return (fn) => runtime.database.withTenant(tenantId, fn);
  }
  if (projectId === null) {
    throw new EventError(EVENT_ERROR_CODES.eventContractInvalid, {
      cause: new Error(`"${eventType}" is project-bound and names no project`),
    });
  }
  return (fn) => runtime.database.withScope({ tenantId, projectId, ...party }, fn);
}

function isTenantGone(error: unknown): boolean {
  const { pgCode, constraint } = driverFacts(error);
  return (
    pgCode === FOREIGN_KEY_VIOLATION &&
    constraint?.startsWith(INBOX_TENANT_CONSTRAINT_PREFIX) === true
  );
}

/** The class of what failed, and an effect's own code. */
function causeFields(error: unknown): Record<string, unknown> {
  if (error instanceof EffectDeliveryError) {
    return { effectCode: error.effectCode, cause: errorClassName(error.cause ?? error) };
  }
  return { cause: errorClassName(error) };
}

/** Structured-log fields: ids and codes only, never payload content (ADR-0013 D9). */
function logFields(
  consumer: ConsumerDefinition,
  envelope: EventEnvelope | undefined,
  clock: Clock,
  startedAt: number,
  code: string,
  delivery: DeliveryContext,
): Record<string, unknown> {
  return {
    service: 'worker',
    consumer: consumer.name,
    code,
    ...(delivery.attempt === undefined ? {} : { attempt: delivery.attempt }),
    durationMs: clock.now().getTime() - startedAt,
    ...(envelope === undefined
      ? {}
      : {
          eventId: envelope.eventId,
          eventType: envelope.eventType,
          tenantId: envelope.tenantId,
          correlationId: envelope.correlationId,
        }),
  };
}

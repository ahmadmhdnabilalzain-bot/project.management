/**
 * Stable reason codes of the event transport (ADR-0013 D9). A code is what logs,
 * metrics and a failed job carry: never a message built from payload content.
 */
export const EVENT_ERROR_CODES = {
  handlerRetryable: 'HANDLER_RETRYABLE',
  handlerNonRetryable: 'HANDLER_NON_RETRYABLE',
  eventContractInvalid: 'EVENT_CONTRACT_INVALID',
  invalidEnvelopeSignature: 'INVALID_ENVELOPE_SIGNATURE',
  envelopeConsumerMismatch: 'ENVELOPE_CONSUMER_MISMATCH',
  envelopeTooOld: 'ENVELOPE_TOO_OLD',
  unknownEventVersion: 'UNKNOWN_EVENT_VERSION',
  orderGap: 'ORDER_GAP',
  dbUnavailable: 'DB_UNAVAILABLE',
  valkeyUnavailable: 'VALKEY_UNAVAILABLE',
  tenantGone: 'TENANT_GONE',
  /**
   * BullMQ failed the job because its worker stopped renewing the lock (a stall), not
   * because a handler threw. Set by BullMQ, never retried: BullMQ moves the job to the
   * failed set itself, so no backoff strategy runs for it.
   */
  jobStalled: 'JOB_STALLED',
  /** Producer misuse: `emit` called outside a tenant transaction, or for an unregistered type. */
  outboxOutsideTenantTransaction: 'OUTBOX_OUTSIDE_TENANT_TRANSACTION',
  eventTypeUnregistered: 'EVENT_TYPE_UNREGISTERED',
  /** Start-up refusals (ADR-0013 D3, D12). */
  valkeyPolicyInvalid: 'VALKEY_POLICY_INVALID',
  signingKeyMissing: 'SIGNING_KEY_MISSING',
} as const;

export type EventErrorCode = (typeof EVENT_ERROR_CODES)[keyof typeof EVENT_ERROR_CODES];

/**
 * Codes the consumer must not retry: the same input fails the same way (ADR-0013 D5).
 * `UNKNOWN_EVENT_VERSION` is not one: during a rolling upgrade an old worker takes an event a
 * newer one knows (ADR-0013 Amendment 4).
 */
const NON_RETRYABLE: ReadonlySet<EventErrorCode> = new Set([
  EVENT_ERROR_CODES.handlerNonRetryable,
  EVENT_ERROR_CODES.eventContractInvalid,
  EVENT_ERROR_CODES.invalidEnvelopeSignature,
  EVENT_ERROR_CODES.envelopeConsumerMismatch,
  EVENT_ERROR_CODES.envelopeTooOld,
]);

export function isRetryableCode(code: EventErrorCode): boolean {
  return !NON_RETRYABLE.has(code);
}

/**
 * A typed event-transport failure. `message` is the code itself on purpose: the
 * message of a failed job is stored in Valkey, which must never learn what a
 * handler saw (ADR-0013 D5). Diagnostic detail goes in `cause`, which only
 * reaches the structured log.
 */
export class EventError extends Error {
  readonly code: EventErrorCode;

  constructor(code: EventErrorCode, options?: { readonly cause?: unknown }) {
    super(code, options);
    this.name = 'EventError';
    this.code = code;
  }
}

/**
 * Product defaults (docs/api/conventions.md sections 4.3 and 4.4). Injected so
 * a deployment can change them without touching the service.
 */
export interface IdempotencyOptions {
  /** How long a stored response stays replayable: 7 days, long enough for a field crew's offline queue. */
  readonly retentionSeconds: number;
  /** How long a duplicate waits for the first request before `IDEMPOTENCY_IN_PROGRESS`. */
  readonly lockTimeoutMs: number;
  /** Sent as `Retry-After` with `IDEMPOTENCY_IN_PROGRESS`. */
  readonly retryAfterSeconds: number;
  /** Largest JSON body stored for replay. A larger one is a programming error. */
  readonly maxBodyBytes: number;
}

export const DEFAULT_IDEMPOTENCY_OPTIONS: IdempotencyOptions = {
  retentionSeconds: 7 * 24 * 60 * 60,
  lockTimeoutMs: 2_000,
  retryAfterSeconds: 2,
  maxBodyBytes: 65_536,
};

export const IDEMPOTENCY_OPTIONS = Symbol('IDEMPOTENCY_OPTIONS');
export const IDEMPOTENCY_STORE = Symbol('IDEMPOTENCY_STORE');

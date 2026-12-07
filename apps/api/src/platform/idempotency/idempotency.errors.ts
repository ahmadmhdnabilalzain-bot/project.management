import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

/** 400: the route requires an `Idempotency-Key` and the request has none. */
export class IdempotencyKeyRequiredError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.idempotencyKeyRequired,
      HTTP_BAD_REQUEST,
      'This request must carry an Idempotency-Key header.',
    );
  }
}

/** 400: the `Idempotency-Key` header is not a quoted 8 to 64 character key. */
export class IdempotencyKeyInvalidError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.idempotencyKeyInvalid,
      HTTP_BAD_REQUEST,
      'The Idempotency-Key header must be a quoted string of 8 to 64 characters: letters, digits, dot, underscore, tilde or hyphen.',
    );
  }
}

/**
 * 409: another request holds this key and did not finish within the lock
 * timeout. The client retries after `retryAfterSeconds` (sent as `Retry-After`).
 */
export class IdempotencyInProgressError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(
      PROBLEM_CODES.idempotencyInProgress,
      HTTP_CONFLICT,
      'An identical request is still being processed. Retry shortly.',
    );
  }
}

/** 422: the key was already used with a different method, route, record or body. Nothing ran. */
export class IdempotencyKeyReusedError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.idempotencyKeyReused,
      HTTP_UNPROCESSABLE,
      'This Idempotency-Key was already used for a different request. Send a new key for a new operation.',
    );
  }
}

/**
 * A programming error, not a client error: an idempotent route returned a body
 * above the store's limit, or a non-2xx response. Idempotent routes return
 * small 2xx bodies (a reference and a few fields). Surfaces as 500 and rolls
 * the whole request back, so nothing half-happens.
 */
export class IdempotentResponseNotStorableError extends Error {
  constructor(reason: string) {
    super(`Idempotent response cannot be stored: ${reason}`);
    this.name = 'IdempotentResponseNotStorableError';
  }
}

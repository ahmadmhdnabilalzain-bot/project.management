import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';
import { RequestValidationError } from '../errors/request-validation.error.js';

/**
 * Optimistic concurrency for versioned records (docs/api/conventions.md section 5).
 *
 * A versioned record has `row_version`, an integer that starts at 1 and grows
 * by exactly 1 on every committed change (the database trigger
 * `bump_row_version` guarantees it, so no repository can forget). On the wire
 * it is `rowVersion` in the body and the strong validator `ETag: "7"`. A write
 * names the version it read in `If-Match`. A version never travels in a
 * request body (leader ruling R2).
 */

/** `row_version` is an `integer` column: positive, at most 2^31 - 1. */
const MAX_ROW_VERSION = 2_147_483_647;
const STRONG_ETAG = /^"([0-9]{1,10})"$/;

const HTTP_CONFLICT = 409;
const HTTP_PRECONDITION_REQUIRED = 428;

/** 428: a write to a versioned record carried no `If-Match` header. A client bug, not a conflict. */
export class PreconditionRequiredError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.preconditionRequired,
      HTTP_PRECONDITION_REQUIRED,
      'This request must carry an If-Match header with the ETag of the record you read.',
    );
  }
}

/**
 * 409: `If-Match` names a version that is no longer current (leader ruling,
 * conventions section 5.3). `currentRowVersion` is kept for logs and for the
 * problem `params` member once it exists in `@pm/contracts`; it is never put
 * in the message.
 */
export class StaleVersionError extends DomainError {
  constructor(
    readonly expectedRowVersion: number,
    readonly currentRowVersion: number,
  ) {
    super(
      PROBLEM_CODES.staleVersion,
      HTTP_CONFLICT,
      'The record was changed by someone else. Reload it and apply your change again.',
    );
  }
}

/** The strong `ETag` for a row version: `7` becomes `"7"`. */
export function formatRowVersionEtag(rowVersion: number): string {
  assertRowVersion(rowVersion);
  return `"${String(rowVersion)}"`;
}

/**
 * Reads the row version a client names in `If-Match`.
 *
 * - header absent: `428 PRECONDITION_REQUIRED`;
 * - present but not exactly one strong ETag of ours (`*`, a weak `W/"7"`, a
 *   list, an empty value, a non-number): `400 VALIDATION_FAILED`.
 *   `*` is refused because it defeats the check.
 */
export function parseIfMatch(header: string | readonly string[] | undefined): number {
  if (header === undefined) {
    throw new PreconditionRequiredError();
  }
  const value = typeof header === 'string' ? header : header.join(', ');
  const match = STRONG_ETAG.exec(value.trim());
  const rowVersion = match?.[1] === undefined ? Number.NaN : Number(match[1]);
  if (!Number.isInteger(rowVersion) || rowVersion < 1 || rowVersion > MAX_ROW_VERSION) {
    throw new RequestValidationError([
      {
        path: 'headers.if-match',
        message: 'If-Match must be exactly one strong ETag from a previous response, such as "7".',
      },
    ]);
  }
  return rowVersion;
}

/** Throws `STALE_VERSION` unless the version the client read is the stored one. */
export function assertRowVersionMatches(expected: number, current: number): void {
  if (expected !== current) {
    throw new StaleVersionError(expected, current);
  }
}

function assertRowVersion(rowVersion: number): void {
  if (!Number.isInteger(rowVersion) || rowVersion < 1 || rowVersion > MAX_ROW_VERSION) {
    throw new RangeError('A row version is an integer from 1 to 2147483647.');
  }
}

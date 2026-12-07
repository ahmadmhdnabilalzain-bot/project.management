/**
 * Classification of a failed publish (an ADR-0013 D5 clarification).
 *
 * A TRANSPORT failure says nothing about the row: Valkey could not be reached or is
 * not accepting writes right now. The relay releases the claim and refunds
 * `claim_count`, so a short outage does not quarantine healthy rows (a long one can: see
 * the streak guard in `relay.ts`), and it stops the
 * batch so later rows cannot overtake the failed one.
 *
 * Everything else is PERMANENT: the same row fails the same way again (a
 * serialisation TypeError, an oversized payload, a rejected command). The claim is
 * NOT refunded, so `claim_count` climbs to `maxClaims` and the quarantine takes the
 * row; the batch goes on, as it does for a row that cannot be signed.
 *
 * The transport list is closed on purpose: an unknown error is permanent, because a
 * wrongly refunded error would retry forever and block the rows behind it. The relay
 * has a second guard for that case (`maxRefundedFailures`).
 */
export type PublishFailureClass = 'transport' | 'permanent';

/** Raised by the relay when one publish exceeds `publishTimeoutMs`. A hung socket and a dead server look alike, so it counts as transport. */
export class PublishTimeoutError extends Error {
  constructor() {
    super('publish timed out');
    this.name = 'PublishTimeoutError';
  }
}

/** Node socket error codes that mean the connection failed or dropped. */
const TRANSPORT_ERRNO: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

/** Error class names raised by ioredis and by our own timeout when the connection is unusable. */
const TRANSPORT_ERROR_NAMES: ReadonlySet<string> = new Set([
  'MaxRetriesPerRequestError',
  'PublishTimeoutError',
]);

/** ioredis's message when a command meets a closed connection. */
const CLOSED_CONNECTION_MESSAGES: ReadonlySet<string> = new Set(['Connection is closed.']);

/** First word of a Valkey error reply that means "not now": loading its dataset, a read-only replica, out of memory, cluster down, retry, no master. */
const TRANSIENT_REPLY_PREFIXES = [
  'LOADING',
  'READONLY',
  'OOM',
  'CLUSTERDOWN',
  'TRYAGAIN',
  'MASTERDOWN',
] as const;

export function classifyPublishError(error: unknown): PublishFailureClass {
  if (!(error instanceof Error)) {
    return 'permanent';
  }
  const code = (error as { code?: unknown }).code;
  const isTransport =
    TRANSPORT_ERROR_NAMES.has(error.name) ||
    CLOSED_CONNECTION_MESSAGES.has(error.message) ||
    (typeof code === 'string' && TRANSPORT_ERRNO.has(code)) ||
    (error.name === 'ReplyError' &&
      TRANSIENT_REPLY_PREFIXES.some((prefix) => error.message.startsWith(`${prefix} `)));
  return isTransport ? 'transport' : 'permanent';
}

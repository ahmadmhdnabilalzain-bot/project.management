/** Socket errors that mean the connection failed or dropped. */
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
/** SQLSTATEs that mean "not now": shutting down, starting up, or out of connection slots. */
const SERVER_STATES: ReadonlySet<string> = new Set(['57P01', '57P02', '57P03', '53300']);
/** What `pg` says, without a code, when a connection is lost or cannot be had in time. */
const DRIVER_MESSAGES = ['Connection terminated', 'timeout exceeded when trying to connect'];
const MAX_CAUSE_DEPTH = 5;

/**
 * Whether a failure means the database cannot be reached, as opposed to a statement it refused.
 * The answer to the first is 503 and a retry; the second is a bug and stays a 500.
 */
export function isDatabaseUnavailable(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > MAX_CAUSE_DEPTH) return false;
  const { code } = error as { code?: unknown };
  if (
    typeof code === 'string' &&
    (TRANSPORT_ERRNO.has(code) || SERVER_STATES.has(code) || code.startsWith('08'))
  ) {
    return true;
  }
  return (
    DRIVER_MESSAGES.some((message) => error.message.startsWith(message)) ||
    isDatabaseUnavailable(error.cause, depth + 1)
  );
}

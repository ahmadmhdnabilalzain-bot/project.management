import { EVENT_ERROR_CODES, EventError, type EventErrorCode } from '../errors.js';

/** PostgreSQL error classes that mean "try again later": connection, serialization, deadlock, lock and statement timeouts. */
const TRANSIENT_PG_CODES: ReadonlySet<string> = new Set(['40001', '40P01', '55P03', '57014']);
const CONNECTION_ERROR_CLASS = '08';
const SHUTDOWN_ERROR_CLASS = '57P';

/** Walks the `cause` chain, outermost first. Bounded, so a cyclic chain cannot hang a worker. */
function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  const maxDepth = 8;
  while (current !== undefined && current !== null && chain.length < maxDepth) {
    chain.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return chain;
}

interface DriverErrorFacts {
  readonly pgCode?: string;
  readonly constraint?: string;
}

/** The SQLSTATE and constraint of the driver error inside a (possibly wrapped) failure. */
export function driverFacts(error: unknown): DriverErrorFacts {
  const found = causeChain(error).find(
    (link) => typeof link === 'object' && link !== null && 'code' in link && isSqlState(link.code),
  );
  if (typeof found !== 'object' || found === null) {
    return {};
  }
  const constraint =
    'constraint' in found && typeof found.constraint === 'string' ? found.constraint : undefined;
  return {
    pgCode: (found as { code: string }).code,
    ...(constraint === undefined ? {} : { constraint }),
  };
}

/** A SQLSTATE is five characters of digits and upper-case letters. */
function isSqlState(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value);
}

/**
 * Sorts a failure into the stable reason codes of ADR-0013 D5 and D9. A typed
 * `EventError` keeps its own code; a transient database failure is `DB_UNAVAILABLE`;
 * anything else a handler throws is retryable until `attempts` runs out.
 */
export function classifyFailure(error: unknown): EventErrorCode {
  if (error instanceof EventError) {
    return error.code;
  }
  const { pgCode } = driverFacts(error);
  if (
    pgCode !== undefined &&
    (TRANSIENT_PG_CODES.has(pgCode) ||
      pgCode.startsWith(CONNECTION_ERROR_CLASS) ||
      pgCode.startsWith(SHUTDOWN_ERROR_CLASS))
  ) {
    return EVENT_ERROR_CODES.dbUnavailable;
  }
  return EVENT_ERROR_CODES.handlerRetryable;
}

/**
 * The error that leaves the wrapper, and so the only thing BullMQ stores as the
 * failure: a fresh `EventError` whose message is the code, with no `cause` and no
 * stack frames (the stack trace limit is zero while it is built). Valkey never
 * learns what a handler saw (ADR-0013 D5, ET-17).
 */
export function sanitiseFailure(code: EventErrorCode): EventError {
  const previousLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 0;
  try {
    return new EventError(code);
  } finally {
    Error.stackTraceLimit = previousLimit;
  }
}

/** The error class name only: messages can echo payload values or connection strings. */
export function errorClassName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

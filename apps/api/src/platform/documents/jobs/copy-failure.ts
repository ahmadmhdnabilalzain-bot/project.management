import { CANONICAL_COPY_FAILURE_CODES, type CanonicalCopyFailureCode } from '@pm/contracts';

/**
 * What stands for a code that is not in the contract: a job that ended, and one that is still
 * queued after a fault of the queue, the database or the storage.
 */
export const STAND_IN_FAILURES = [
  'FAILED',
  'SERVICE_FAULT',
] as const satisfies readonly CanonicalCopyFailureCode[];

const [ENDED, STILL_AWAITED] = STAND_IN_FAILURES;
const KNOWN: ReadonlySet<string> = new Set(CANONICAL_COPY_FAILURE_CODES);
const isKnown = (code: string): code is CanonicalCopyFailureCode => KNOWN.has(code);

/**
 * A job row may hold a code of the event transport or the database. Every reader goes through
 * here, so that only a code of the contract leaves the API.
 */
export function publicCopyFailure(code: string, ended: boolean): CanonicalCopyFailureCode {
  if (isKnown(code)) return code;
  return ended ? ENDED : STILL_AWAITED;
}

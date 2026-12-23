/**
 * Why the canonical copy of an uploaded PDF was not made. A closed list: every code has words in
 * each language, and the API's tests hold the job to it.
 */
export const CANONICAL_COPY_FAILURE_CODES = [
  'SOURCE_UNREADABLE',
  'SOURCE_DAMAGED',
  'SOURCE_ENCRYPTED',
  'SOURCE_UNFLATTENABLE',
  'SOURCE_UNSAFE_CONTENT',
  'SOURCE_UNSUPPORTED_PAGE',
  'SOURCE_UNKNOWN_CONTENT',
  'SOURCE_GONE',
  'SOURCE_TOO_LARGE',
  'SOURCE_CHANGED',
  'SOURCE_INFECTED',
  'SOURCE_REJECTED',
  'INTERRUPTED',
  'TIME_LIMIT',
  'MEMORY_LIMIT',
  'LEASE_EXPIRED',
  'EFFECT_TIMEOUT',
  'NOT_CANONICAL',
  'OVERLAY_UNUSABLE',
  'PAGE_MISMATCH',
  'FAILED',
  /** A fault of ours, not of the file: the job stays queued. */
  'SERVICE_FAULT',
] as const;

export type CanonicalCopyFailureCode = (typeof CANONICAL_COPY_FAILURE_CODES)[number];

import { createHash } from 'node:crypto';

/**
 * How a warning names a stored object. A key is part of what reaches a file, so it is not written
 * out: this is the first 12 hex digits of its SHA-256, which an operator can match against the
 * same digest of the keys listed from the bucket or the table.
 */
export const objectRef = (storageKey: string): string =>
  createHash('sha256').update(storageKey).digest('hex').slice(0, 12);

/**
 * What a warning says about a failure. Providers and drivers echo the object they failed on in
 * messages and fields, so only the underlying error's name and code are kept.
 */
export function failureFields(error: unknown): { errorName: string; errorCode?: string } {
  let origin = error;
  while (origin instanceof Error && origin.cause instanceof Error) {
    origin = origin.cause;
  }
  if (!(origin instanceof Error)) {
    return { errorName: typeof origin };
  }
  const { code } = origin as { code?: unknown };
  return { errorName: origin.name, ...(typeof code === 'string' ? { errorCode: code } : {}) };
}

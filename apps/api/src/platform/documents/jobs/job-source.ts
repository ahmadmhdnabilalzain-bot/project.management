import { createHash } from 'node:crypto';
import type { CanonicalCopyFailureCode } from '@pm/contracts';
import { EffectFailure } from '../../events/consumers/effect-failure.js';
import { type ObjectStorage, ObjectTooLargeError } from '../../storage/index.js';

/** What a job that reads an upload ends it with, before the file is even looked at. */
export const SOURCE_FAILURES = [
  'SOURCE_GONE',
  'SOURCE_TOO_LARGE',
  'SOURCE_CHANGED',
] as const satisfies readonly CanonicalCopyFailureCode[];

export const sourceFailure = (
  code: (typeof SOURCE_FAILURES)[number],
  cause?: unknown,
): EffectFailure => new EffectFailure(code, { retryable: false, cause });

export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** The stored upload, only if it is still the bytes that were scanned. */
export async function readSource(
  deps: {
    readonly storage: Pick<ObjectStorage, 'readBytes'>;
    /** The largest upload that is read into memory. */
    readonly maxSourceBytes: number;
  },
  source: { readonly storageKey: string; readonly sha256: string },
  signal: AbortSignal,
): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await deps.storage.readBytes(source.storageKey, deps.maxSourceBytes, signal);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      throw sourceFailure('SOURCE_TOO_LARGE', error);
    }
    throw error;
  }
  if (sha256Of(bytes) !== source.sha256) {
    throw sourceFailure('SOURCE_CHANGED');
  }
  return bytes;
}

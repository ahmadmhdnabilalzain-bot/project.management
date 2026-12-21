import { z } from 'zod';

import { SignatureCoreError } from './errors.js';
import type { StepId } from './verify-types.js';

/**
 * The shape each `ok` lookup value must have. A wrong shape is a bug in the
 * calling adapter, not bad evidence, so it throws `LOOKUP_VALUE_INVALID` and
 * names the step instead of failing later with a bare `TypeError`.
 */

const bytes = z.instanceof(Uint8Array);

export const chainValue = z.array(z.unknown());

export const columnsValue = z.object({
  hmacKey: bytes,
  storedBytes: z.record(z.string(), bytes.nullable()),
});

export const snapshotValue = bytes;

export const attachmentsValue = z.object({
  blobSha256: z.record(z.string(), z.string().nullable()),
  currentDocumentVersionIds: z.array(z.string()),
});

/** Throws unless `value` has the shape of `schema`. The value itself is used unchanged. */
export function assertLookupValue(step: StepId, schema: z.ZodType, value: unknown): void {
  const parsed = schema.safeParse(value);
  if (parsed.success) return;
  const where = parsed.error.issues.map((issue) => issue.path.join('.') || '$').join(', ');
  throw new SignatureCoreError(
    'LOOKUP_VALUE_INVALID',
    `the ${step} lookup returned a malformed value at ${where}`,
  );
}

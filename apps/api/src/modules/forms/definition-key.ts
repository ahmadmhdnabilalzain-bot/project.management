import { randomBytes } from 'node:crypto';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Viewer } from './template-access.js';

/**
 * A key is unique in the tenant, so choosing one tells the chooser whether it is in use. Only the
 * host chooses: every other organisation's key is made here, unguessable, and no answer to it
 * depends on the templates of others (design forms-builder §2.3).
 */
const GENERATED_PREFIX = 'org.';
const RANDOM_BYTES = 16;

export function withAssignedKey(
  viewer: Viewer,
  document: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (!viewer.isHost) {
    return { ...document, key: `${GENERATED_PREFIX}${randomBytes(RANDOM_BYTES).toString('hex')}` };
  }
  const { key } = document;
  if (typeof key === 'string' && key.startsWith(GENERATED_PREFIX)) {
    throw new RequestValidationError([
      { path: 'document.key', message: `Keys starting "${GENERATED_PREFIX}" are reserved.` },
    ]);
  }
  return document;
}

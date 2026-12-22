import type { PinoLogger } from 'nestjs-pino';
import { ObjectStorageError } from '../../platform/storage/index.js';
import { AttachmentStorageUnavailableError } from './attachment.errors.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentTransition } from './attachment.repository.js';
import type { AttachmentStatus } from './attachment-status.js';

export type AttachmentLogger = Pick<PinoLogger, 'info' | 'warn'>;

/**
 * Where an object lives while the client uploads it, and where the server keeps the checked copy.
 * Pending keys start with a fixed prefix, not the tenant, because the upload identity's policy and
 * the bucket lifecycle rule (`infra/storage/`) can only name a literal prefix.
 */
export const PENDING_PREFIX = 'pending/';

export const pendingKeyFor = (tenantId: string, id: string): string =>
  `${PENDING_PREFIX}${tenantId}/${id}`;

export const storedKeyFor = (tenantId: string, id: string): string => `t/${tenantId}/stored/${id}`;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * The three layouts an upload object can have; the group that matches is the tenant.
 * Matches "pending/<uuid>/<uuid>" and "t/<uuid>/stored/<uuid>"; rejects "t/<uuid>/exports/<uuid>".
 * The `t/<uuid>/pending/` form is what uploads used before pending keys got their own prefix.
 */
const UPLOAD_KEY = new RegExp(`^(?:pending/(${UUID})|t/(${UUID})/(?:stored|pending))/${UUID}$`);

/** The tenant a key was built for, or `undefined` if uploads do not write keys of that shape. */
export function tenantOfKey(key: string): string | undefined {
  const match = UPLOAD_KEY.exec(key);
  return match?.[1] ?? match?.[2];
}

/** The row names a key that is not its tenant's: never sign, read or copy it. */
export class AttachmentKeyMismatchError extends Error {
  constructor() {
    super('A storage key does not belong to the tenant of its attachment');
    this.name = 'AttachmentKeyMismatchError';
  }
}

export function assertOwnKey(attachment: { tenantId: string; storageKey: string }): void {
  if (tenantOfKey(attachment.storageKey) !== attachment.tenantId) {
    throw new AttachmentKeyMismatchError();
  }
}

/** Storage failures become a 503 with the provider error as `cause`; the client never sees it. */
export async function callStorage<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ObjectStorageError) {
      throw new AttachmentStorageUnavailableError({ cause: error });
    }
    throw error;
  }
}

/** The guarded update from the state `attachment` was read in. */
export function statusChange(
  attachment: AttachmentRecord,
  to: AttachmentStatus,
  now: Date,
  storageKey?: string,
): AttachmentTransition {
  return {
    tenantId: attachment.tenantId,
    id: attachment.id,
    from: attachment.status,
    expectedRowVersion: attachment.rowVersion,
    to,
    ...(storageKey === undefined ? {} : { storageKey }),
    now,
  };
}

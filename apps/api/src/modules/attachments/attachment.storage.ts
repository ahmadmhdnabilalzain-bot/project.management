import type { PinoLogger } from 'nestjs-pino';
import { ObjectStorageError } from '../../platform/storage/index.js';
import { AttachmentStorageUnavailableError } from './attachment.errors.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentTransition } from './attachment.repository.js';
import type { AttachmentStatus } from './attachment-status.js';

export type AttachmentLogger = Pick<PinoLogger, 'info' | 'warn'>;

/** Where an object lives while the client uploads it, and where the server keeps the checked copy. */
export const PENDING_STAGE = 'pending';
export const STORED_STAGE = 'stored';

export const storageKeyFor = (tenantId: string, stage: string, id: string): string =>
  `t/${tenantId}/${stage}/${id}`;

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

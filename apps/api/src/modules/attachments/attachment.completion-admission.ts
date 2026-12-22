/**
 * Who may confirm an upload right now. Two limits, both refusing at once rather than queueing:
 *
 * - one attempt per attachment, across every replica: a lease on the row, which runs out by itself
 *   if the process holding it dies;
 * - a cap per process on how many large files are being hashed, so they cannot take all the
 *   memory and storage connections.
 */
import { rowAddress, scopeOfRow } from './attachment.repository.js';
import {
  AttachmentCompletionBusyError,
  AttachmentCompletionCapacityError,
} from './attachment.errors.js';
import { failureFields } from './attachment.log-fields.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentRuntime } from './attachment.ports.js';
import type { AttachmentRepository } from './attachment.repository.js';
import type { AttachmentLogger } from './attachment.storage.js';

const MIB = 1_048_576;
const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;
const LARGE_FILE_MIB = 8;
/** The hashing limit is this much grace plus the file's time at a slow rate from storage. */
const DIGEST_GRACE_MS = 30_000;
const SLOWEST_DIGEST_MIB_PER_SECOND = 10;
/** Room on top of the hashing limit for the inspection, the copy and the database, with retries. */
const LEASE_MARGIN_MINUTES = 5;

/** Files above this many bytes count against the per-process cap. */
export const LARGE_FILE_BYTES = LARGE_FILE_MIB * MIB;

/** How long a refused caller is told to wait. */
export const COMPLETION_RETRY_AFTER_SECONDS = 10;

export const digestTimeoutMs = (sizeBytes: number): number =>
  DIGEST_GRACE_MS + Math.ceil(sizeBytes / (SLOWEST_DIGEST_MIB_PER_SECOND * MIB)) * SECOND_MS;

/** The longest one completion of a file this size may hold its attachment. */
export const completionLeaseMs = (sizeBytes: number): number =>
  digestTimeoutMs(sizeBytes) + LEASE_MARGIN_MINUTES * MINUTE_MS;

export class HashingSlots {
  private taken = 0;

  constructor(private readonly limit: number) {}

  async use<T>(sizeBytes: number, work: () => Promise<T>): Promise<T> {
    if (sizeBytes <= LARGE_FILE_BYTES) {
      return work();
    }
    if (this.taken >= this.limit) {
      throw new AttachmentCompletionCapacityError(COMPLETION_RETRY_AFTER_SECONDS);
    }
    this.taken += 1;
    try {
      return await work();
    } finally {
      this.taken -= 1;
    }
  }
}

export interface LeaseDependencies {
  readonly repository: AttachmentRepository;
  readonly runtime: AttachmentRuntime;
  readonly logger: AttachmentLogger;
}

/** The pending row as this attempt holds it, and when it stops holding it. */
export interface LeasedAttachment {
  readonly attachment: AttachmentRecord;
  readonly leaseUntil: Date;
}

/**
 * Runs `work` as the only one confirming or scanning this attachment. If the row can no longer be
 * claimed because its status moved on, that outcome is the answer.
 */
export async function underCompletionLease(
  { repository, runtime, logger }: LeaseDependencies,
  attachment: AttachmentRecord,
  work: (leased: LeasedAttachment) => Promise<AttachmentRecord>,
): Promise<AttachmentRecord> {
  const { id } = attachment;
  const address = rowAddress(attachment);
  const now = runtime.now();
  const leaseUntil = new Date(now.getTime() + completionLeaseMs(attachment.sizeBytes));
  const claimed = await repository.claimCompletion({
    id,
    ...address,
    expectedRowVersion: attachment.rowVersion,
    now,
    leaseUntil,
  });
  if (claimed === undefined) {
    const current = await repository.findById(scopeOfRow(attachment), id);
    if (current !== undefined && current.status !== attachment.status) {
      return current;
    }
    throw new AttachmentCompletionBusyError(COMPLETION_RETRY_AFTER_SECONDS);
  }
  try {
    return await work({ attachment: claimed, leaseUntil });
  } finally {
    try {
      await repository.releaseCompletion({ id, ...address, leaseUntil });
    } catch (error) {
      // Never replaces the outcome of `work`.
      logger.warn(
        { ...failureFields(error), attachmentId: id },
        'Could not release a completion lease; it will run out by itself',
      );
    }
  }
}

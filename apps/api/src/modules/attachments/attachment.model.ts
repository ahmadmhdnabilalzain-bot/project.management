import type { Principal } from '@pm/policy';
import type { AttachmentRefusalReason } from '../../platform/database/schema/index.js';
import type { AttachmentStatus } from './attachment-status.js';

/** One attachment as the service sees it, independent of how it is stored. */
export interface AttachmentRecord {
  readonly id: string;
  readonly tenantId: string;
  /** Absent on a private file, which has no project; `ownerOrgId` is set instead. */
  readonly projectId?: string;
  /** The company that holds a private file: its presence says the row is in `prv_attachments`. */
  readonly ownerOrgId?: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly uploadedBy: string;
  readonly originalFilename: string;
  readonly declaredContentType: string;
  readonly sizeBytes: number;
  readonly status: AttachmentStatus;
  readonly storageKey: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly rowVersion: number;
  readonly scanAttempts: number;
  readonly scannedAt: Date | null;
  /** Why the platform refused the file for good; absent or `null` when it did not. */
  readonly refusalReason?: AttachmentRefusalReason | null;
  /** When the object of an infected or refused file was removed; `null` while it may be stored. */
  readonly objectRemovedAt?: Date | null;
  /** While in the future, one completion or the orphan sweep holds this pending row. */
  readonly completionLeaseUntil?: Date | null;
  /** The stored bytes' hash, on grant-protected files. */
  readonly sha256?: string | null;
  /**
   * Set only on a grant-protected file: the company it was read or added as, which every later
   * statement about the row binds. Its presence says which of the two tables holds the row.
   */
  readonly protectedFor?: string;
  /** The company whose file a grant-protected one is: only it changes the row. */
  readonly uploadedOrgId?: string;
}

/**
 * Who is calling and on which project. Tenant, user and principal come from the verified
 * session, the project from the route path; none of them from a body or a header.
 */
export interface AttachmentCaller {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly principal: Principal;
}

/** The record an attachment hangs off, as the owning module names it. */
export interface RecordReference {
  readonly recordType: string;
  readonly recordId: string;
}

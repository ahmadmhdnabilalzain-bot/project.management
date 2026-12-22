import type { AttachmentStatus } from './attachment-status.js';

/** One attachment as the service sees it, independent of how it is stored. */
export interface AttachmentRecord {
  readonly id: string;
  readonly tenantId: string;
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
  /** While in the future, one completion or the orphan sweep holds this pending row. */
  readonly completionLeaseUntil?: Date | null;
}

/** The authenticated user a request acts as. Tenant and user come from the session, never the body. */
export interface AttachmentCaller {
  readonly tenantId: string;
  readonly userId: string;
}

/** The record an attachment hangs off, as the owning module names it. */
export interface RecordReference {
  readonly recordType: string;
  readonly recordId: string;
}

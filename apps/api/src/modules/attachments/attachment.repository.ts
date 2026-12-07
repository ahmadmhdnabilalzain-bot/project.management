import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { Database } from '../../platform/database/database.js';
import { attachments } from '../../platform/database/schema/index.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentStatus } from './attachment-status.js';

export type NewAttachment = Omit<
  AttachmentRecord,
  'updatedAt' | 'rowVersion' | 'scanAttempts' | 'scannedAt'
>;

/** The tenant and project a query runs under: both bound in the transaction for row-level security. */
export interface AttachmentScope {
  readonly tenantId: string;
  readonly projectId: string;
}

export interface AttachmentTransition {
  readonly tenantId: string;
  readonly projectId: string;
  readonly id: string;
  /** The update applies only if the row still has this status and version (optimistic concurrency). */
  readonly from: AttachmentStatus;
  readonly expectedRowVersion: number;
  readonly to: AttachmentStatus;
  readonly storageKey?: string;
  readonly now: Date;
  /** Adds one to `scan_attempts`: a scan that reached no verdict. */
  readonly countScanAttempt?: boolean;
  /** Sets `scanned_at`: a scan that reached a verdict. */
  readonly scannedAt?: Date;
}

/**
 * Persistence for attachment metadata. Every method opens its own short transaction bound to the
 * tenant AND the project, so no network call to object storage ever happens while a database
 * transaction is open (Standards §8) and the `tenant_project_scope` policy applies to each query.
 */
export abstract class AttachmentRepository {
  abstract insert(attachment: NewAttachment, now: Date): Promise<AttachmentRecord>;
  /** `undefined` when the id does not exist in this tenant and project (row-level security hides the rest). */
  abstract findById(scope: AttachmentScope, id: string): Promise<AttachmentRecord | undefined>;
  /** `undefined` when the row changed since it was read. */
  abstract transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined>;
}

@Injectable()
export class DrizzleAttachmentRepository extends AttachmentRepository {
  constructor(@Inject(Database) private readonly database: Database) {
    super();
  }

  async insert(attachment: NewAttachment, now: Date): Promise<AttachmentRecord> {
    const [row] = await this.database.withProject(attachment.tenantId, attachment.projectId, (tx) =>
      tx
        .insert(attachments)
        .values({ ...attachment, createdAt: now, updatedAt: now })
        .returning(),
    );
    if (row === undefined) {
      throw new Error('Inserting an attachment returned no row.');
    }
    return row;
  }

  async findById(scope: AttachmentScope, id: string): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withProject(scope.tenantId, scope.projectId, (tx) =>
      tx.select().from(attachments).where(eq(attachments.id, id)).limit(1),
    );
    return row;
  }

  async transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withProject(change.tenantId, change.projectId, (tx) =>
      tx
        .update(attachments)
        .set({
          status: change.to,
          ...(change.storageKey === undefined ? {} : { storageKey: change.storageKey }),
          ...(change.scannedAt === undefined ? {} : { scannedAt: change.scannedAt }),
          ...(change.countScanAttempt === true
            ? { scanAttempts: sql`${attachments.scanAttempts} + 1` }
            : {}),
          updatedAt: change.now,
          rowVersion: change.expectedRowVersion + 1,
        })
        .where(
          and(
            eq(attachments.id, change.id),
            eq(attachments.status, change.from),
            eq(attachments.rowVersion, change.expectedRowVersion),
          ),
        )
        .returning(),
    );
    return row;
  }
}

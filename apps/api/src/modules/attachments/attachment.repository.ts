import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lte, or, sql, inArray } from 'drizzle-orm';
import { Database } from '../../platform/database/database.js';
import { attachments } from '../../platform/database/schema/index.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentStatus } from './attachment-status.js';

export type NewAttachment = Omit<
  AttachmentRecord,
  'updatedAt' | 'rowVersion' | 'scanAttempts' | 'scannedAt' | 'completionLeaseUntil'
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

/** Takes the completion lease of a pending row, if nobody holds it. */
export interface CompletionClaim extends AttachmentScope {
  readonly id: string;
  readonly expectedRowVersion: number;
  readonly now: Date;
  readonly leaseUntil: Date;
}

export interface CompletionRelease extends AttachmentScope {
  readonly id: string;
  /** Releases only this lease, never one somebody else took since. */
  readonly leaseUntil: Date;
}

/**
 * Persistence for attachment metadata. Every method opens its own short transaction bound to the
 * tenant AND the project, so no network call to object storage ever happens while a database
 * transaction is open (Standards §8) and the `tenant_project_scope` policy applies to each query.
 */
export abstract class AttachmentRepository {
  /** `tx` joins the caller's transaction (the idempotency claim); it must be scoped to the attachment's project. */
  abstract insert(
    attachment: NewAttachment,
    now: Date,
    tx?: TenantTransaction,
  ): Promise<AttachmentRecord>;
  /** `undefined` when the id does not exist in this tenant and project (row-level security hides the rest). */
  abstract findById(scope: AttachmentScope, id: string): Promise<AttachmentRecord | undefined>;
  /** The row of this tenant and project that names the key, for the orphan sweep. */
  abstract findByStorageKey(
    scope: AttachmentScope,
    storageKey: string,
  ): Promise<AttachmentRecord | undefined>;
  /**
   * The status of the grant-protected file naming the key. The sweep acts for no company, so it
   * cannot read those rows; without this answer it would take their files for orphans.
   */
  abstract findProtectedStatusByStorageKey(
    scope: AttachmentScope,
    storageKey: string,
  ): Promise<AttachmentStatus | undefined>;
  /** `undefined` when the row changed, left `pending_upload`, or its lease is held. */
  abstract claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined>;
  abstract releaseCompletion(release: CompletionRelease): Promise<void>;
  /** `undefined` when the row changed since it was read. */
  abstract transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined>;
}

@Injectable()
export class DrizzleAttachmentRepository extends AttachmentRepository {
  constructor(@Inject(Database) private readonly database: Database) {
    super();
  }

  async insert(
    attachment: NewAttachment,
    now: Date,
    tx?: TenantTransaction,
  ): Promise<AttachmentRecord> {
    const write = (transaction: TenantTransaction) =>
      transaction
        .insert(attachments)
        .values({ ...attachment, createdAt: now, updatedAt: now })
        .returning();
    const [row] =
      tx === undefined
        ? await this.database.withScope(
            { tenantId: attachment.tenantId, projectId: attachment.projectId },
            write,
          )
        : await write(tx);
    if (row === undefined) {
      throw new Error('Inserting an attachment returned no row.');
    }
    return row;
  }

  async findById(scope: AttachmentScope, id: string): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withScope(
      { tenantId: scope.tenantId, projectId: scope.projectId },
      (tx) => tx.select().from(attachments).where(eq(attachments.id, id)).limit(1),
    );
    return row;
  }

  async findByStorageKey(
    scope: AttachmentScope,
    storageKey: string,
  ): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withScope(
      { tenantId: scope.tenantId, projectId: scope.projectId },
      (tx) => tx.select().from(attachments).where(eq(attachments.storageKey, storageKey)).limit(1),
    );
    return row;
  }

  async findProtectedStatusByStorageKey(
    scope: AttachmentScope,
    storageKey: string,
  ): Promise<AttachmentStatus | undefined> {
    const { rows } = await this.database.withScope(
      { tenantId: scope.tenantId, projectId: scope.projectId },
      (tx) =>
        tx.execute<{ status: AttachmentStatus | null }>(
          sql`select pm_grants.attachment_status_of_key(${storageKey}) as status`,
        ),
    );
    return rows[0]?.status ?? undefined;
  }

  async claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withScope(
      { tenantId: claim.tenantId, projectId: claim.projectId },
      (tx) =>
        tx
          .update(attachments)
          .set({
            completionLeaseUntil: claim.leaseUntil,
            updatedAt: claim.now,
            rowVersion: claim.expectedRowVersion + 1,
          })
          .where(
            and(
              eq(attachments.id, claim.id),
              inArray(attachments.status, ['pending_upload', 'quarantined']),
              eq(attachments.rowVersion, claim.expectedRowVersion),
              or(
                isNull(attachments.completionLeaseUntil),
                lte(attachments.completionLeaseUntil, claim.now),
              ),
            ),
          )
          .returning(),
    );
    return row;
  }

  async releaseCompletion(release: CompletionRelease): Promise<void> {
    await this.database.withScope(
      { tenantId: release.tenantId, projectId: release.projectId },
      (tx) =>
        tx
          .update(attachments)
          .set({ completionLeaseUntil: null })
          .where(
            and(
              eq(attachments.id, release.id),
              eq(attachments.completionLeaseUntil, release.leaseUntil),
            ),
          ),
    );
  }

  async transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withScope(
      { tenantId: change.tenantId, projectId: change.projectId },
      (tx) =>
        tx
          .update(attachments)
          .set({
            status: change.to,
            completionLeaseUntil: null,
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

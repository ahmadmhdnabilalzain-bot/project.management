import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { Database } from '../../platform/database/database.js';
import { attachments, tenants } from '../../platform/database/schema/index.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentStatus } from './attachment-status.js';

export type NewAttachment = Omit<
  AttachmentRecord,
  'updatedAt' | 'rowVersion' | 'completionLeaseUntil'
>;

/** Applies only to a `pending_upload` row at this version whose lease, if any, has run out. */
export interface CompletionClaim {
  readonly tenantId: string;
  readonly id: string;
  readonly expectedRowVersion: number;
  readonly now: Date;
  readonly leaseUntil: Date;
}

/** Clears the lease only if it is still the one that was claimed. */
export interface CompletionRelease {
  readonly tenantId: string;
  readonly id: string;
  readonly leaseUntil: Date;
}

export interface AttachmentTransition {
  readonly tenantId: string;
  readonly id: string;
  /** The update applies only if the row still has this status and version (optimistic concurrency). */
  readonly from: AttachmentStatus;
  readonly expectedRowVersion: number;
  readonly to: AttachmentStatus;
  readonly storageKey?: string;
  readonly now: Date;
}

/**
 * Persistence for attachment metadata. Every method opens its own short tenant transaction, so
 * no network call to object storage ever happens while a database transaction is open (Standards §8).
 */
export abstract class AttachmentRepository {
  abstract insert(attachment: NewAttachment, now: Date): Promise<AttachmentRecord>;
  /** `undefined` when the id does not exist in this tenant (row-level security hides other tenants). */
  abstract findById(tenantId: string, id: string): Promise<AttachmentRecord | undefined>;
  /** The row of this tenant that refers to the object, if any does. */
  abstract findByStorageKey(
    tenantId: string,
    storageKey: string,
  ): Promise<AttachmentRecord | undefined>;
  /** Whether this database has the tenant at all, for the orphan sweep. */
  abstract tenantExists(tenantId: string): Promise<boolean>;
  abstract holdsAnyTenant(): Promise<boolean>;
  /** `undefined` when the row changed since it was read. */
  abstract transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined>;
  /** `undefined` when someone else holds the row or it changed since it was read. */
  abstract claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined>;
  abstract releaseCompletion(release: CompletionRelease): Promise<void>;
}

@Injectable()
export class DrizzleAttachmentRepository extends AttachmentRepository {
  constructor(@Inject(Database) private readonly database: Database) {
    super();
  }

  async insert(attachment: NewAttachment, now: Date): Promise<AttachmentRecord> {
    const [row] = await this.database.withTenant(attachment.tenantId, (tx) =>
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

  async findById(tenantId: string, id: string): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withTenant(tenantId, (tx) =>
      tx.select().from(attachments).where(eq(attachments.id, id)).limit(1),
    );
    return row;
  }

  async findByStorageKey(
    tenantId: string,
    storageKey: string,
  ): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withTenant(tenantId, (tx) =>
      tx.select().from(attachments).where(eq(attachments.storageKey, storageKey)).limit(1),
    );
    return row;
  }

  async tenantExists(tenantId: string): Promise<boolean> {
    const rows = await this.database.withTenant(tenantId, (tx) =>
      tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).limit(1),
    );
    return rows.length > 0;
  }

  /** Through the definer function: row-level security hides every tenant without a scope. */
  async holdsAnyTenant(): Promise<boolean> {
    const { rows } = await this.database.client.execute<{ state: string }>(
      sql`select public.installation_tenant_state() as state`,
    );
    return rows[0]?.state !== 'none';
  }

  async transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withTenant(change.tenantId, (tx) =>
      tx
        .update(attachments)
        .set({
          status: change.to,
          ...(change.storageKey === undefined ? {} : { storageKey: change.storageKey }),
          completionLeaseUntil: null,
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

  async claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined> {
    const [row] = await this.database.withTenant(claim.tenantId, (tx) =>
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
            eq(attachments.status, 'pending_upload'),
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
    await this.database.withTenant(release.tenantId, (tx) =>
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
}

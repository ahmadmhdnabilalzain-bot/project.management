import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { Database } from '../../platform/database/database.js';
import {
  type AttachmentRefusalReason,
  attachments,
  grtAttachments,
  prvAttachments,
  tenants,
} from '../../platform/database/schema/index.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentStatus } from './attachment-status.js';
import type { FileHome } from './attachment.storage.js';
import { addedByPeople } from './record-files.js';

export type NewAttachment = Omit<
  AttachmentRecord,
  | 'updatedAt'
  | 'rowVersion'
  | 'scanAttempts'
  | 'scannedAt'
  | 'completionLeaseUntil'
  | 'refusalReason'
  | 'objectRemovedAt'
>;

/**
 * What a query runs under, bound in the transaction for row-level security: the tenant, and the
 * project or, for a private file, the company that holds it.
 */
export interface AttachmentScope extends FileHome {
  /** The acting company. Without it grant-protected files are not looked for. */
  readonly partyOrgId?: string;
}

/** A check that runs in the writing transaction, before the write. */
export type Admission = (tx: TenantTransaction) => Promise<void>;

export type ListedAttachment = AttachmentRecord & { readonly cursorAt: string };

export interface RecordPage {
  readonly limit: number;
  /** The last row of the page before. */
  readonly after?: InstantPosition | undefined;
  /** Only the files this company uploaded. Grant-protected rows alone record a company. */
  readonly uploadedOrgId?: string | undefined;
}

/** What a later statement about this row has to carry. */
export interface RowAddress extends FileHome {
  readonly protectedFor?: string;
}

export interface AttachmentTransition extends RowAddress {
  /** Recorded on grant-protected files only, as the upload leaves `pending_upload`. */
  readonly sha256?: string;
  /** Runs first, in the same transaction; a throw leaves the row as it was. */
  readonly admit?: Admission;
  /** Runs last, in the same transaction, only if the row changed; a throw undoes the change. */
  readonly after?: Admission;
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
  /** Refuses the file for good, with the reason its uploader is told. */
  readonly refusalReason?: AttachmentRefusalReason;
}

/** Takes the completion lease of a pending row, if nobody holds it. */
export interface CompletionClaim extends RowAddress {
  readonly id: string;
  readonly expectedRowVersion: number;
  readonly now: Date;
  readonly leaseUntil: Date;
}

export interface CompletionRelease extends RowAddress {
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
    admit?: Admission,
  ): Promise<AttachmentRecord>;
  /**
   * The record's files that are not rejected or deleted, newest first; at most `limit` + 1, so the
   * caller knows whether another page follows.
   */
  abstract listByRecord(
    address: RowAddress,
    record: { readonly recordType: string; readonly recordId: string },
    page: RecordPage,
  ): Promise<ListedAttachment[]>;
  /** `undefined` when the id does not exist in this tenant and project (row-level security hides the rest). */
  abstract findById(scope: AttachmentScope, id: string): Promise<AttachmentRecord | undefined>;
  /** The row of this tenant and project that names the key, for the orphan sweep. */
  abstract findByStorageKey(
    scope: AttachmentScope,
    storageKey: string,
  ): Promise<AttachmentRecord | undefined>;
  /** Whether this database has the tenant at all, for the orphan sweep. */
  abstract tenantExists(tenantId: string): Promise<boolean>;
  abstract holdsAnyTenant(): Promise<boolean>;
  /** `undefined` when the row changed, left `pending_upload`, or its lease is held. */
  abstract claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined>;
  abstract releaseCompletion(release: CompletionRelease): Promise<void>;
  /** Records that the object of an infected or refused file is gone. */
  abstract markObjectRemoved(file: RowAddress & { readonly id: string }, now: Date): Promise<void>;
  /** `undefined` when the row changed since it was read. */
  abstract transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined>;
}

/** Carries a row's table and company into the next statement about it. */
export const rowAddress = ({
  tenantId,
  projectId,
  ownerOrgId,
  protectedFor,
}: RowAddress): RowAddress => ({
  tenantId,
  ...(projectId === undefined ? {} : { projectId }),
  ...(ownerOrgId === undefined ? {} : { ownerOrgId }),
  ...(protectedFor === undefined ? {} : { protectedFor }),
});

/** The transaction scope of a row: grant-protected and private rows also need the company bound. */
export const scopeOfRow = ({ tenantId, projectId, ownerOrgId, protectedFor }: RowAddress) => {
  const partyOrgId = ownerOrgId ?? protectedFor;
  return {
    tenantId,
    ...(projectId === undefined ? {} : { projectId }),
    ...(partyOrgId === undefined ? {} : { partyOrgId }),
  };
};

/** Puts the company back on a row an update returned, for the next statement. */
const withAddress = (
  row: AttachmentRecord | undefined,
  { protectedFor }: RowAddress,
): AttachmentRecord | undefined =>
  row === undefined || protectedFor === undefined ? row : { ...row, protectedFor };

/** The sibling tables have the columns every statement below uses. */
const tableOf = ({ protectedFor, ownerOrgId }: RowAddress) =>
  (ownerOrgId !== undefined
    ? prvAttachments
    : protectedFor === undefined
      ? attachments
      : grtAttachments) as typeof attachments;

@Injectable()
export class DrizzleAttachmentRepository extends AttachmentRepository {
  constructor(@Inject(Database) private readonly database: Database) {
    super();
  }

  async insert(
    attachment: NewAttachment,
    now: Date,
    tx?: TenantTransaction,
    admit?: Admission,
  ): Promise<AttachmentRecord> {
    const { protectedFor, ...columns } = attachment;
    const values = { ...columns, createdAt: now, updatedAt: now };
    const write = async (transaction: TenantTransaction) => {
      await admit?.(transaction);
      if (attachment.ownerOrgId !== undefined) {
        return transaction
          .insert(prvAttachments)
          .values({ ...values, ownerOrgId: attachment.ownerOrgId })
          .returning();
      }
      const { projectId } = attachment;
      if (projectId === undefined) {
        throw new Error('An attachment needs a project or an owning company.');
      }
      return protectedFor === undefined
        ? transaction
            .insert(attachments)
            .values({ ...values, projectId })
            .returning()
        : transaction
            .insert(grtAttachments)
            .values({ ...values, projectId, uploadedOrgId: protectedFor })
            .returning();
    };
    const [row] =
      tx === undefined
        ? await this.database.withScope(scopeOfRow(attachment), write)
        : await write(tx);
    if (row === undefined) {
      throw new Error('Inserting an attachment returned no row.');
    }
    return protectedFor === undefined ? row : { ...row, protectedFor };
  }

  async listByRecord(
    address: RowAddress,
    { recordType, recordId }: { readonly recordType: string; readonly recordId: string },
    { limit, after, uploadedOrgId }: RecordPage,
  ): Promise<ListedAttachment[]> {
    const files = tableOf(address);
    const rows = await this.database.withScope(scopeOfRow(address), (tx) =>
      tx
        .select({ ...getTableColumns(files), cursorAt: exactInstant(files.createdAt) })
        .from(files)
        .where(
          and(
            eq(files.recordType, recordType),
            eq(files.recordId, recordId),
            notInArray(files.status, ['rejected', 'deleted']),
            // Only this table holds what the platform makes of a file.
            address.protectedFor === undefined ? undefined : addedByPeople,
            uploadedOrgId === undefined
              ? undefined
              : eq(grtAttachments.uploadedOrgId, uploadedOrgId),
            after === undefined
              ? undefined
              : or(
                  sql`${files.createdAt} < ${after.at}::timestamptz`,
                  and(sql`${files.createdAt} = ${after.at}::timestamptz`, gt(files.id, after.id)),
                ),
          ),
        )
        .orderBy(desc(files.createdAt), asc(files.id))
        .limit(limit + 1),
    );
    return rows.map((row) =>
      address.protectedFor === undefined ? row : { ...row, protectedFor: address.protectedFor },
    );
  }

  async findById(scope: AttachmentScope, id: string): Promise<AttachmentRecord | undefined> {
    const { tenantId, projectId, ownerOrgId, partyOrgId } = scope;
    const home = rowAddress({
      tenantId,
      ...(projectId === undefined ? {} : { projectId }),
      ...(ownerOrgId === undefined ? {} : { ownerOrgId }),
    });
    const files = tableOf(home);
    const [row] = await this.database.withScope(scopeOfRow(home), (tx) =>
      tx.select().from(files).where(eq(files.id, id)).limit(1),
    );
    if (row !== undefined || ownerOrgId !== undefined || partyOrgId === undefined) {
      return row;
    }
    const held = { ...home, protectedFor: partyOrgId };
    const [shared] = await this.database.withScope(scopeOfRow(held), (tx) =>
      tx.select().from(grtAttachments).where(eq(grtAttachments.id, id)).limit(1),
    );
    return shared === undefined ? undefined : { ...shared, protectedFor: partyOrgId };
  }

  async findByStorageKey(
    scope: AttachmentScope,
    storageKey: string,
  ): Promise<AttachmentRecord | undefined> {
    const files = tableOf(scope);
    const [row] = await this.database.withScope(scopeOfRow(scope), (tx) =>
      tx.select().from(files).where(eq(files.storageKey, storageKey)).limit(1),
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

  async claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined> {
    const attachments = tableOf(claim);
    const [row] = await this.database.withScope(scopeOfRow(claim), (tx) =>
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
    return withAddress(row, claim);
  }

  async markObjectRemoved(file: RowAddress & { readonly id: string }, now: Date): Promise<void> {
    const files = tableOf(file);
    await this.database.withScope(scopeOfRow(file), (tx) =>
      tx
        .update(files)
        .set({ objectRemovedAt: now, updatedAt: now, rowVersion: sql`${files.rowVersion} + 1` })
        .where(and(eq(files.id, file.id), isNull(files.objectRemovedAt))),
    );
  }

  async releaseCompletion(release: CompletionRelease): Promise<void> {
    const attachments = tableOf(release);
    await this.database.withScope(scopeOfRow(release), (tx) =>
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
    const attachments = tableOf(change);
    // Only the shared and private tables keep the hash.
    const hash =
      change.protectedFor === undefined && change.ownerOrgId === undefined
        ? undefined
        : change.sha256;
    const [row] = await this.database.withScope(scopeOfRow(change), async (tx) => {
      await change.admit?.(tx);
      const changed = await tx
        .update(attachments)
        .set({
          ...(hash === undefined ? {} : ({ sha256: hash } as object)),
          status: change.to,
          completionLeaseUntil: null,
          ...(change.storageKey === undefined ? {} : { storageKey: change.storageKey }),
          ...(change.scannedAt === undefined ? {} : { scannedAt: change.scannedAt }),
          ...(change.refusalReason === undefined ? {} : { refusalReason: change.refusalReason }),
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
        .returning();
      if (changed.length > 0) {
        await change.after?.(tx);
      }
      return changed;
    });
    return withAddress(row, change);
  }
}

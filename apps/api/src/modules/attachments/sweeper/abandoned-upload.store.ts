import { and, asc, eq, isNull, lt, lte, or } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { attachments } from '../../../platform/database/schema/index.js';

/** An upload that was never confirmed, as the sweeper sees it. Carries no filename or content. */
export interface AbandonedUpload {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly storageKey: string;
  readonly rowVersion: number;
}

/**
 * The sweeper's view of the attachments table. It runs as its own database role
 * (`pm_attachment_sweeper`), which reaches pending uploads of every tenant through role-targeted
 * row-level security policies and may only move them to `deleted`: no tenant variable is set, and
 * no other table is reachable.
 */
export abstract class AbandonedUploadStore {
  /**
   * Oldest first: pending uploads created before `createdBefore` that no completion holds a live
   * lease on at `now`. A lease taken after this read bumps the row version, so `markDeleted` refuses.
   */
  abstract findAbandoned(createdBefore: Date, now: Date, limit: number): Promise<AbandonedUpload[]>;
  /** `false` when the row changed (confirmed, or already deleted) since it was read. */
  abstract markDeleted(upload: AbandonedUpload, now: Date): Promise<boolean>;
}

export class DrizzleAbandonedUploadStore extends AbandonedUploadStore {
  constructor(private readonly database: Database) {
    super();
  }

  findAbandoned(createdBefore: Date, now: Date, limit: number): Promise<AbandonedUpload[]> {
    return this.database.client
      .select({
        id: attachments.id,
        tenantId: attachments.tenantId,
        projectId: attachments.projectId,
        storageKey: attachments.storageKey,
        rowVersion: attachments.rowVersion,
      })
      .from(attachments)
      .where(
        and(
          eq(attachments.status, 'pending_upload'),
          lt(attachments.createdAt, createdBefore),
          or(isNull(attachments.completionLeaseUntil), lte(attachments.completionLeaseUntil, now)),
        ),
      )
      .orderBy(asc(attachments.createdAt))
      .limit(limit);
  }

  async markDeleted(upload: AbandonedUpload, now: Date): Promise<boolean> {
    // No RETURNING on purpose: PostgreSQL also checks the SELECT policy against the new row for a
    // RETURNING clause, and a `deleted` row is no longer visible to the sweeper (its policy only
    // shows pending uploads), so the statement would fail. The affected-row count is enough.
    const result = await this.database.client
      .update(attachments)
      .set({ status: 'deleted', updatedAt: now, rowVersion: upload.rowVersion + 1 })
      .where(
        and(
          eq(attachments.id, upload.id),
          eq(attachments.status, 'pending_upload'),
          eq(attachments.rowVersion, upload.rowVersion),
        ),
      );
    return result.rowCount === 1;
  }
}

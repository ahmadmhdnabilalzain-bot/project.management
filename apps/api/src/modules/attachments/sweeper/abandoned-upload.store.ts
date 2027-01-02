import { and, asc, eq, isNull, lt, lte, or } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import {
  attachments,
  grtAttachments,
  prvAttachments,
} from '../../../platform/database/schema/index.js';

/** An upload that was never confirmed, as the sweeper sees it. Carries no filename or content. */
export interface AbandonedUpload {
  readonly id: string;
  readonly tenantId: string;
  /** Absent on a private file, which has no project. */
  readonly projectId?: string;
  readonly storageKey: string;
  readonly rowVersion: number;
  /** Which of the sibling tables holds the row. */
  readonly table: TableName;
}

const TABLES = {
  attachments,
  grt_attachments: grtAttachments,
  prv_attachments: prvAttachments,
} as const;
type TableName = keyof typeof TABLES;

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

  /** Every table, oldest first overall, at most `limit`. */
  async findAbandoned(createdBefore: Date, now: Date, limit: number): Promise<AbandonedUpload[]> {
    const found = await Promise.all(
      (Object.keys(TABLES) as TableName[]).map(async (name) => {
        const table = TABLES[name] as typeof attachments;
        const rows = await this.database.client
          .select({
            id: table.id,
            tenantId: table.tenantId,
            ...('projectId' in TABLES[name] ? { projectId: table.projectId } : {}),
            storageKey: table.storageKey,
            rowVersion: table.rowVersion,
            createdAt: table.createdAt,
          })
          .from(table)
          .where(
            and(
              eq(table.status, 'pending_upload'),
              lt(table.createdAt, createdBefore),
              or(isNull(table.completionLeaseUntil), lte(table.completionLeaseUntil, now)),
            ),
          )
          .orderBy(asc(table.createdAt))
          .limit(limit);
        return rows.map((row) => ({ ...row, table: name }));
      }),
    );
    return found
      .flat()
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit)
      .map(({ createdAt: _createdAt, ...upload }) => upload);
  }

  async markDeleted(upload: AbandonedUpload, now: Date): Promise<boolean> {
    // No RETURNING on purpose: PostgreSQL also checks the SELECT policy against the new row for a
    // RETURNING clause, and a `deleted` row is no longer visible to the sweeper (its policy only
    // shows pending uploads), so the statement would fail. The affected-row count is enough.
    const table = TABLES[upload.table] as typeof attachments;
    const result = await this.database.client
      .update(table)
      .set({ status: 'deleted', updatedAt: now, rowVersion: upload.rowVersion + 1 })
      .where(
        and(
          eq(table.id, upload.id),
          eq(table.status, 'pending_upload'),
          eq(table.rowVersion, upload.rowVersion),
        ),
      );
    return result.rowCount === 1;
  }
}

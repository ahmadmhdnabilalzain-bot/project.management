import type { SubmittalFile, SubmittalFileRole } from '@pm/contracts';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { grtAttachments, submittalFiles } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';

/** Reads and writes of what each file of a revision is. Every call runs inside `withScope`. */
export class SubmittalFileRepository {
  /** The role of this file on the revision, replacing an earlier one. */
  async setFile(
    tx: TenantTransaction,
    file: {
      readonly tenantId: string;
      readonly projectId: string;
      readonly revisionId: string;
      readonly userId: string;
    } & SubmittalFile,
  ): Promise<void> {
    await tx
      .insert(submittalFiles)
      .values({
        tenantId: file.tenantId,
        projectId: file.projectId,
        submittalRevisionId: file.revisionId,
        attachmentId: file.attachmentId,
        role: file.role,
        createdBy: file.userId,
      })
      .onConflictDoUpdate({
        target: [submittalFiles.tenantId, submittalFiles.attachmentId],
        set: { role: file.role },
      });
  }

  async removeFile(tx: TenantTransaction, revisionId: string, attachmentId: string) {
    const removed = await tx
      .delete(submittalFiles)
      .where(
        and(
          eq(submittalFiles.submittalRevisionId, revisionId),
          eq(submittalFiles.attachmentId, attachmentId),
        ),
      )
      .returning({ id: submittalFiles.id });
    return removed.length > 0;
  }

  /**
   * Closes the upload from any state. The new row version makes a confirmation or a scan that is
   * still running miss the row, so neither brings the file back.
   */
  async retireUpload(tx: TenantTransaction, attachmentId: string): Promise<void> {
    await tx
      .update(grtAttachments)
      .set({
        status: 'deleted',
        completionLeaseUntil: null,
        updatedAt: sql`now()`,
        rowVersion: sql`${grtAttachments.rowVersion} + 1`,
      })
      .where(eq(grtAttachments.id, attachmentId));
  }

  /** True when this is an upload of the revision, by its own company, that was not deleted. */
  async isFileOf(
    tx: TenantTransaction,
    revision: { readonly id: string; readonly ownerOrgId: string },
    attachmentId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: grtAttachments.id })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.id, attachmentId),
          eq(grtAttachments.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
          eq(grtAttachments.recordId, revision.id),
          eq(grtAttachments.uploadedOrgId, revision.ownerOrgId),
          ne(grtAttachments.status, 'deleted'),
        ),
      );
    return rows.length > 0;
  }

  /** The named files of each revision, deleted uploads left out. */
  async filesOf(tx: TenantTransaction, revisionIds: readonly string[]) {
    if (revisionIds.length === 0) return new Map<string, SubmittalFile[]>();
    const rows = await tx
      .select({
        revisionId: submittalFiles.submittalRevisionId,
        attachmentId: submittalFiles.attachmentId,
        role: submittalFiles.role,
      })
      .from(submittalFiles)
      .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
      .where(
        and(
          inArray(submittalFiles.submittalRevisionId, [...revisionIds]),
          ne(grtAttachments.status, 'deleted'),
        ),
      )
      .orderBy(submittalFiles.createdAt, submittalFiles.id);
    return new Map(
      [...Map.groupBy(rows, (row) => row.revisionId)].map(([id, own]) => [
        id,
        own.map(({ attachmentId, role }) => ({ attachmentId, role: role as SubmittalFileRole })),
      ]),
    );
  }
}

/** The writes that open and close revisions after a submittal was sent. All inside `withScope`. */
import { and, desc, eq, ne } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Submittal } from './submittal.model.js';
import { submittalRevisions } from './submittal.schema.js';

/**
 * The draft of the next revision, with the fields of the one before. Its row version starts
 * above that one's, so that an `ETag` of the old revision never matches it. No `RETURNING`, as
 * with `insert`: the caller grants it next.
 */
export async function insertRevision(
  tx: TenantTransaction,
  previous: Submittal,
  draft: { readonly id: string; readonly tenantId: string; readonly userId: string; at: Date },
): Promise<void> {
  const { titleEn, titleAr, specSection, countryOfOrigin, drawingRef } = previous;
  const { disciplineCode, wbsNodeId, locationNodeId, subcontractorOrgId } = previous;
  await tx.insert(submittalRevisions).values({
    id: draft.id,
    tenantId: draft.tenantId,
    projectId: previous.projectId,
    ownerOrgId: previous.ownerOrgId,
    submittalId: previous.id,
    revisionNo: previous.revisionNo + 1,
    rowVersion: previous.rowVersion + 1,
    titleEn,
    titleAr,
    specSection,
    countryOfOrigin,
    drawingRef,
    disciplineCode,
    wbsNodeId,
    locationNodeId,
    subcontractorOrgId,
    createdBy: draft.userId,
    updatedBy: draft.userId,
    createdAt: draft.at,
    updatedAt: draft.at,
  });
}

/**
 * The revisions a withdrawal closes. A draft that follows a sent revision is thrown away, a
 * first draft is withdrawn itself, and the latest revision that was sent back is withdrawn.
 */
export async function withdrawRevisions(
  tx: TenantTransaction,
  shown: Submittal,
  change: { readonly userId: string; readonly at: Date },
): Promise<void> {
  const stamp = { updatedBy: change.userId, updatedAt: change.at };
  if (shown.state === 'draft') {
    await tx
      .update(submittalRevisions)
      .set({ ...stamp, state: shown.revisionNo === 1 ? 'withdrawn' : 'discarded' })
      .where(eq(submittalRevisions.id, shown.revisionId));
  }
  const [sent] = await tx
    .select({ id: submittalRevisions.id, state: submittalRevisions.state })
    .from(submittalRevisions)
    .where(
      and(eq(submittalRevisions.submittalId, shown.id), ne(submittalRevisions.state, 'discarded')),
    )
    .orderBy(desc(submittalRevisions.revisionNo))
    .limit(1);
  // Still sent back only where no chain was left to close (a later revision was recalled).
  if (sent?.state === 'returned' || sent?.state === 'rejected') {
    await tx
      .update(submittalRevisions)
      .set({ ...stamp, state: 'withdrawn' })
      .where(eq(submittalRevisions.id, sent.id));
  }
}

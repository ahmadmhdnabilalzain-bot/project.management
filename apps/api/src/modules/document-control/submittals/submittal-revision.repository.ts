/** The writes that open and close revisions after a submittal was sent. All inside `withScope`. */
import { PROPOSED_COMPANY_FIELDS, type ProposedCompanyField } from './domain/proposed-company.js';
import { eq, max } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Submittal } from './submittal.model.js';
import { submittalRevisions, submittals } from './submittal.schema.js';

/**
 * The draft of the next revision, with the fields of the one shown. Its number and row version
 * start above those of every revision, a discarded draft included, so that no `ETag` given out
 * before matches it. No `RETURNING`, as with `insert`: the caller grants it next.
 */
export async function insertRevision(
  tx: TenantTransaction,
  previous: Submittal,
  draft: { readonly id: string; readonly tenantId: string; readonly userId: string; at: Date },
): Promise<void> {
  const [used] = await tx
    .select({
      revisionNo: max(submittalRevisions.revisionNo),
      rowVersion: max(submittalRevisions.rowVersion),
    })
    .from(submittalRevisions)
    .where(eq(submittalRevisions.submittalId, previous.id));
  const { titleEn, titleAr, specSection, countryOfOrigin, drawingRef, sampleDescription } =
    previous;
  const { specSectionId, activityNodeId } = previous;
  const { disciplineCode, wbsNodeId, locationNodeId, subcontractorOrgId } = previous;
  await tx.insert(submittalRevisions).values({
    id: draft.id,
    tenantId: draft.tenantId,
    projectId: previous.projectId,
    ownerOrgId: previous.ownerOrgId,
    submittalId: previous.id,
    revisionNo: (used?.revisionNo ?? previous.revisionNo) + 1,
    rowVersion: (used?.rowVersion ?? previous.rowVersion) + 1,
    titleEn,
    titleAr,
    specSection,
    specSectionId,
    activityNodeId,
    countryOfOrigin,
    sampleDescription,
    ...proposedCompanyColumns(previous),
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

/** The proposed company is carried to the next revision as it stood, empty fields too. */
const proposedCompanyColumns = (previous: Record<ProposedCompanyField, string | null>) =>
  Object.fromEntries(PROPOSED_COMPANY_FIELDS.map((field) => [field, previous[field]]));

/**
 * What a withdrawal writes beyond the chain: the mark that every holder of the record reads, and
 * the draft, which is thrown away when a sent revision precedes it.
 */
export async function withdrawRevisions(
  tx: TenantTransaction,
  shown: Submittal,
  change: { readonly userId: string; readonly at: Date },
): Promise<void> {
  const stamp = { updatedBy: change.userId, updatedAt: change.at };
  await tx
    .update(submittals)
    .set({ ...stamp, withdrawnAt: change.at })
    .where(eq(submittals.id, shown.id));
  if (shown.state !== 'draft') return;
  await tx
    .update(submittalRevisions)
    .set({ ...stamp, state: shown.revisionNo === 1 ? 'withdrawn' : 'discarded' })
    .where(eq(submittalRevisions.id, shown.revisionId));
}

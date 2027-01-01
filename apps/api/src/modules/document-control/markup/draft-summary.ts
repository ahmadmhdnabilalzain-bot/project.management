import type { MarkupDocument, ReviewDrafts } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { verdictDraftVersions } from '../closeout/closeout.sealing.js';
import { markupDrafts, reviewCommentDrafts } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/**
 * What a decision on this step would seal. Row security gives the drafts of the acting company
 * alone, so the same words from the read route and from the decision mean the same drafts.
 */
export async function summariseDrafts(
  tx: TenantTransaction,
  stepId: string,
): Promise<ReviewDrafts> {
  const layers = await tx
    .select({
      id: markupDrafts.id,
      version: markupDrafts.rowVersion,
      document: markupDrafts.document,
    })
    .from(markupDrafts)
    .where(eq(markupDrafts.workflowStepId, stepId));
  const comments = await tx
    .select({ id: reviewCommentDrafts.id, version: reviewCommentDrafts.rowVersion })
    .from(reviewCommentDrafts)
    .where(eq(reviewCommentDrafts.workflowStepId, stepId));
  const versions = [
    ...[...layers, ...comments].map((row) => `${row.id}:${String(row.version)}`),
    // Verdicts on answers are in the digest, not in the counts the dialog names.
    ...(await verdictDraftVersions(tx, stepId)),
  ];
  return {
    marks: layers.reduce(
      (total, layer) => total + (layer.document as MarkupDocument).annotations.length,
      0,
    ),
    comments: comments.length,
    digest: createHash('sha256').update(versions.sort().join('\n')).digest('hex'),
  };
}

/**
 * Who reads the CAD file of a drawing under review besides the company that uploaded it: a
 * consultant with a review step on the revision, from the moment the step opens. A client and other
 * contractors read its PDF. The download and what the screen offers both ask here.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { submittalReviewSteps } from './submittal.schema.js';

export async function consultantReviewersOf(
  tx: TenantTransaction,
  revisionIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (revisionIds.length === 0) return new Map();
  const rows = await tx
    .select({
      revisionId: submittalReviewSteps.submittalRevisionId,
      organisationId: submittalReviewSteps.organisationId,
    })
    .from(submittalReviewSteps)
    .innerJoin(
      participants,
      and(
        eq(participants.tenantId, submittalReviewSteps.tenantId),
        eq(participants.projectId, submittalReviewSteps.projectId),
        eq(participants.organisationId, submittalReviewSteps.organisationId),
      ),
    )
    .where(
      and(
        inArray(submittalReviewSteps.submittalRevisionId, [...revisionIds]),
        eq(participants.partyClass, 'consultant'),
        // A suspended company reads on; it only stops writing (RULINGS, state of a participation).
        inArray(participants.status, ['active', 'suspended']),
        isNull(participants.deletedAt),
      ),
    );
  return new Map(
    [...Map.groupBy(rows, (row) => row.revisionId)].map(([id, own]) => [
      id,
      own.map((row) => row.organisationId),
    ]),
  );
}

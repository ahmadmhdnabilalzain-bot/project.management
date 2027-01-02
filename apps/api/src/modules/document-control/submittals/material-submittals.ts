import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import type { MaterialSubmittalSource } from '../../../platform/material-submittals/material-submittals.js';
import { submittalRevisions, submittals } from './submittal.schema.js';

/** Codes A and B (design 02 section 3.3). */
const APPROVED_STATES: readonly string[] = ['approved', 'approved_with_comments'];

/**
 * The submittals' answer to the material port: the latest revision that was sent decides, so a
 * newer round that is open or refused takes the approval away.
 */
export const materialSubmittalSource: MaterialSubmittalSource = {
  async own(tx, { projectId, ownerOrgId }, ids) {
    const rows = await tx
      .selectDistinctOn([submittals.id], { id: submittals.id, state: submittalRevisions.state })
      .from(submittals)
      .leftJoin(
        submittalRevisions,
        and(
          eq(submittalRevisions.submittalId, submittals.id),
          notInArray(submittalRevisions.state, ['draft', 'discarded']),
        ),
      )
      .where(
        and(
          inArray(submittals.id, [...ids]),
          eq(submittals.projectId, projectId),
          eq(submittals.ownerOrgId, ownerOrgId),
          eq(submittals.kind, 'mas'),
        ),
      )
      .orderBy(submittals.id, desc(submittalRevisions.revisionNo));
    return new Map(rows.map(({ id, state }) => [id, APPROVED_STATES.includes(state ?? '')]));
  },
};

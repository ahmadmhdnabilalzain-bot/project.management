import { and, eq } from 'drizzle-orm';
import type { DrawingApproval } from '../register/drawing-approval.js';
import { drawingRevisions } from '../register/drawings.schema.js';
import { submittalRevisions } from './submittal.schema.js';

/**
 * The submittals module's answer to the register: a shop or as-built sheet may be published once
 * the submittal revision it names is approved. Approved with comments does not count yet: design 02
 * §3.5 also needs every action of the review closed, and actions arrive with M02-5a.
 */
export const approvedSubmittalBehind: DrawingApproval = {
  async isApproved(tx, { projectId, revisionId }) {
    const rows = await tx
      .select({ id: submittalRevisions.id })
      .from(drawingRevisions)
      .innerJoin(
        submittalRevisions,
        eq(submittalRevisions.id, drawingRevisions.sourceSubmittalRevisionId),
      )
      .where(
        and(
          eq(drawingRevisions.projectId, projectId),
          eq(drawingRevisions.id, revisionId),
          eq(submittalRevisions.state, 'approved'),
        ),
      );
    return rows.length > 0;
  },
};

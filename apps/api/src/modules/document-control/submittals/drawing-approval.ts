import { and, eq } from 'drizzle-orm';
import { grtAttachments } from '../../../platform/database/schema/index.js';
import type { DrawingApproval } from '../register/drawing-approval.js';
import { drawingReferenceMismatch } from '../register/drawing.errors.js';
import { drawingRevisions, drawings } from '../register/drawings.schema.js';
import { submittalFiles, submittalRevisions } from './submittal.schema.js';

/**
 * The submittals module's answer to the register. A shop or as-built sheet may be published once the
 * submittal revision it names is approved **and** the sheet's file is that revision's reviewed
 * drawing, byte for byte: an approval never carries over to a file nobody looked at. It covers one
 * sheet too: the drawing reference the submittal was approved with is typed text, and must be the
 * register's number of the drawing, letter case and surrounding spaces aside. Approved with
 * comments does not count yet: design 02 §3.5 also needs every action of the review closed, and
 * actions arrive with M02-5a.
 */
export const approvedSubmittalBehind: DrawingApproval = {
  async isApproved(tx, { projectId, revisionId }) {
    const rows = await tx
      .select({ named: submittalRevisions.drawingRef, sheet: drawings.ref })
      .from(drawingRevisions)
      .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
      .innerJoin(
        submittalRevisions,
        eq(submittalRevisions.id, drawingRevisions.sourceSubmittalRevisionId),
      )
      .innerJoin(
        submittalFiles,
        and(
          eq(submittalFiles.submittalRevisionId, submittalRevisions.id),
          eq(submittalFiles.role, 'primary'),
        ),
      )
      .innerJoin(
        grtAttachments,
        and(
          eq(grtAttachments.id, submittalFiles.attachmentId),
          eq(grtAttachments.status, 'clean'),
          eq(grtAttachments.sha256, drawingRevisions.fileSha256),
        ),
      )
      .where(
        and(
          eq(drawingRevisions.projectId, projectId),
          eq(drawingRevisions.id, revisionId),
          eq(submittalRevisions.state, 'approved'),
        ),
      )
      .limit(1);
    const [approval] = rows;
    if (approval === undefined) return false;
    const named = approval.named?.trim() ?? '';
    if (named.toUpperCase() !== approval.sheet.toUpperCase()) {
      throw drawingReferenceMismatch(named, approval.sheet);
    }
    return true;
  },
};

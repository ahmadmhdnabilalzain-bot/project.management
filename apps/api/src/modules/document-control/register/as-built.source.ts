import { and, eq, exists, inArray, sql } from 'drizzle-orm';
import type { AsBuiltDrawingSource } from '../../../platform/as-built/as-built-drawings.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import { DRAWING_REVISION_RECORD_TYPE, drawingRevisions, drawings } from './drawings.schema.js';

/**
 * Published revisions of `as_built` drawings of one originator that the reader holds a grant on;
 * row security decides which of them the caller's company sees.
 */
export const asBuiltDrawingSource: AsBuiltDrawingSource = {
  async published(tx, projectId, revisionIds, { originatorOrgId, readerOrgId }) {
    const readerHoldsIt = tx
      .select({ found: sql`1` })
      .from(recordPartyGrant)
      .where(
        and(
          eq(recordPartyGrant.projectId, projectId),
          eq(recordPartyGrant.recordType, DRAWING_REVISION_RECORD_TYPE),
          eq(recordPartyGrant.recordId, drawingRevisions.id),
          eq(recordPartyGrant.orgId, readerOrgId),
        ),
      );
    const rows = await tx
      .select({
        revisionId: drawingRevisions.id,
        number: drawings.ref,
        code: drawingRevisions.code,
        disciplineCode: drawings.disciplineCode,
      })
      .from(drawingRevisions)
      .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
      .where(
        and(
          eq(drawingRevisions.projectId, projectId),
          eq(drawingRevisions.container, 'published'),
          eq(drawings.drawingType, 'as_built'),
          eq(drawings.ownerOrgId, originatorOrgId),
          exists(readerHoldsIt),
          inArray(drawingRevisions.id, [...revisionIds]),
        ),
      );
    return rows.map(({ revisionId, number, code, disciplineCode }) => ({
      revisionId,
      name: `${number} ${code}`,
      disciplineCode,
    }));
  },
};

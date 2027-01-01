import { and, eq, inArray } from 'drizzle-orm';
import type { AsBuiltDrawingSource } from '../../../platform/as-built/as-built-drawings.js';
import { drawingRevisions, drawings } from './drawings.schema.js';

/** Published revisions of `as_built` drawings; row security decides which the company sees. */
export const asBuiltDrawingSource: AsBuiltDrawingSource = {
  async published(tx, projectId, revisionIds) {
    const rows = await tx
      .select({
        revisionId: drawingRevisions.id,
        number: drawings.ref,
        code: drawingRevisions.code,
      })
      .from(drawingRevisions)
      .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
      .where(
        and(
          eq(drawingRevisions.projectId, projectId),
          eq(drawingRevisions.container, 'published'),
          eq(drawings.drawingType, 'as_built'),
          inArray(drawingRevisions.id, [...revisionIds]),
        ),
      );
    return rows.map(({ revisionId, number, code }) => ({ revisionId, name: `${number} ${code}` }));
  },
};

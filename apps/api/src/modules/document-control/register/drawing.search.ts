import { decide } from '@pm/policy';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  childWords,
  SEARCH_LIMITS,
  type SearchSource,
  storedWords,
} from '../../../platform/search/index.js';
import * as repository from './drawing.repository.js';
import { registerContext } from './drawing.resource.js';
import { drawingRevisions, drawings } from './drawings.schema.js';

/**
 * Drawings in search, decided as on the register and the drawing's page: the register permission,
 * which no trade or place narrows. A sheet number is found only through a revision the company
 * holds.
 */
export function drawingSearchSource(): SearchSource {
  return {
    kind: 'drawing',
    recordType: 'drawing',
    find: async (tx, { principal, projectId }, match) => {
      const resource = registerContext(principal, projectId);
      const { effect } = decide({ principal, permission: 'drawing:view', resource });
      if (effect !== 'allow') return [];
      const candidates = await tx
        .select({ id: drawings.id })
        .from(drawings)
        .where(
          and(
            eq(drawings.projectId, projectId),
            match(
              drawings.ref,
              storedWords(drawings),
              childWords(drawingRevisions, eq(drawingRevisions.drawingId, drawings.id)),
            ),
          ),
        )
        .orderBy(desc(drawings.updatedAt))
        .limit(SEARCH_LIMITS.candidatesPerKind);
      if (candidates.length === 0) return [];
      const seen = await repository.listDrawings(tx, {
        ids: candidates.map((row) => row.id),
        limit: candidates.length,
      });
      if (seen.length === 0) return [];
      const revisions = await tx
        .select({ id: drawingRevisions.drawingId, sheet: drawingRevisions.sheetNumber })
        .from(drawingRevisions)
        .where(
          inArray(
            drawingRevisions.drawingId,
            seen.map(({ drawing }) => drawing.id),
          ),
        );
      return seen.map(({ drawing }) => ({
        id: drawing.id,
        reference: drawing.ref,
        titleEn: drawing.titleEn,
        titleAr: drawing.titleAr,
        body: [
          ...new Set(
            revisions.filter((revision) => revision.id === drawing.id).map((r) => r.sheet),
          ),
        ],
        updatedAt: drawing.updatedAt,
      }));
    },
  };
}

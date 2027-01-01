import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { SEARCH_LIMITS, type SearchSource, storedWords } from '../../../platform/search/index.js';
import { fileText, fileTextWords } from '../../../platform/documents/jobs/file-text.js';
import { locationNodes } from '../../../platform/database/schema/index.js';
import { submittalAccess } from './submittal.access.js';
import type { SubmittalRepository } from './submittal.repository.js';
import {
  SUBMITTAL_RECORD_TYPE,
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalRevisions,
  submittals,
} from './submittal.schema.js';
import { viewableRevisions } from './viewable-revisions.js';

/**
 * Submittals in search. A record is found by what the register shows of it to this company: the
 * latest revision it holds, and only when the policy lets the person view it.
 */
export function submittalSearchSource(repository: SubmittalRepository): SearchSource {
  return {
    kind: 'submittal',
    recordType: SUBMITTAL_RECORD_TYPE,
    find: async (tx, { principal, projectId }, match) => {
      // A change to a draft is written on its revision alone, so that is the time that orders.
      const changed = sql`(select max(r.updated_at) from ${submittalRevisions} r
        where r.submittal_id = ${submittals.id} and r.state <> 'discarded')`;
      const candidates = await tx
        .selectDistinct({ id: submittals.id, changed })
        .from(submittals)
        .innerJoin(submittalRevisions, eq(submittalRevisions.submittalId, submittals.id))
        .where(
          and(
            eq(submittals.projectId, projectId),
            match(
              submittals.ref,
              storedWords(submittals),
              storedWords(submittalRevisions),
              fileTextWords(
                SUBMITTAL_REVISION_RECORD_TYPE,
                sql`select r.id from ${submittalRevisions} r where r.submittal_id = ${submittals.id}`,
              ),
            ),
          ),
        )
        .orderBy(desc(changed))
        .limit(SEARCH_LIMITS.candidatesReadPerKind);
      const access = submittalAccess(principal, projectId);
      return {
        ids: candidates.map((row) => row.id),
        read: async (ids) => {
          const { items } = await repository.page(tx, projectId, {
            ids: [...ids],
            limit: ids.length,
          });
          const seen = items.filter((row) => access.mayView(row));
          if (seen.length === 0) return [];
          const revisions = await tx
            .select({
              recordId: submittalRevisions.id,
              parentId: submittalRevisions.submittalId,
              state: submittalRevisions.state,
              ownerOrgId: submittalRevisions.ownerOrgId,
              disciplineCode: submittalRevisions.disciplineCode,
              locationPath: locationNodes.path,
              createdBy: submittalRevisions.createdBy,
            })
            .from(submittalRevisions)
            .leftJoin(locationNodes, eq(locationNodes.id, submittalRevisions.locationNodeId))
            .where(
              inArray(
                submittalRevisions.submittalId,
                seen.map((row) => row.id),
              ),
            );
          const readable = viewableRevisions(revisions, access).map(({ recordId, parentId }) => ({
            recordId,
            parentId,
          }));
          const pages = await fileText(tx, SUBMITTAL_REVISION_RECORD_TYPE, readable, match);
          return seen.map((row) => ({
            id: row.id,
            reference: row.ref,
            titleEn: row.titleEn,
            titleAr: row.titleAr,
            body: [
              row.specSection,
              row.drawingRef,
              row.countryOfOrigin,
              ...(pages.get(row.id) ?? []),
            ],
            updatedAt: row.updatedAt,
          }));
        },
      };
    },
  };
}

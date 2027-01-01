import { and, desc, eq } from 'drizzle-orm';
import { newestSeen, type SearchSource, storedWords } from '../../../platform/search/index.js';
import { submittalAccess } from './submittal.access.js';
import type { SubmittalRepository } from './submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE, submittalRevisions, submittals } from './submittal.schema.js';

/**
 * Submittals in search. A record is found by what the register shows of it to this company: the
 * latest revision it holds, and only when the policy lets the person view it.
 */
export function submittalSearchSource(repository: SubmittalRepository): SearchSource {
  return {
    kind: 'submittal',
    recordType: SUBMITTAL_RECORD_TYPE,
    find: async (tx, { principal, projectId }, match) => {
      const candidates = await tx
        .selectDistinct({ id: submittals.id, updatedAt: submittals.updatedAt })
        .from(submittals)
        .innerJoin(submittalRevisions, eq(submittalRevisions.submittalId, submittals.id))
        .where(
          and(
            eq(submittals.projectId, projectId),
            match(submittals.ref, storedWords(submittals), storedWords(submittalRevisions)),
          ),
        )
        .orderBy(desc(submittals.updatedAt));
      if (candidates.length === 0) return [];
      const access = submittalAccess(principal, projectId);
      const seen = await newestSeen(
        candidates.map((row) => row.id),
        async (ids) => {
          const { items } = await repository.page(tx, projectId, {
            ids: [...ids],
            limit: ids.length,
          });
          return items.filter((row) => access.mayView(row));
        },
      );
      return seen.map((row) => ({
        id: row.id,
        reference: row.ref,
        titleEn: row.titleEn,
        titleAr: row.titleAr,
        body: [row.specSection, row.drawingRef, row.countryOfOrigin],
        updatedAt: row.updatedAt,
      }));
    },
  };
}

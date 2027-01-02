/**
 * Client decisions in search (design §5.4): found by reference and title. Row security gives each
 * company the decisions it holds, the register's policy narrows them, and the words are those of
 * the version the company reads.
 */
import { SEARCH_LIMITS, type SearchSource, storedWords } from '../../platform/search/index.js';
import { and, desc, eq } from 'drizzle-orm';
import { decisionAccess } from './decision.access.js';
import type { DecisionRepository } from './decision.repository.js';
import { clientDecisions, DECISION_RECORD_TYPE } from './decision.schema.js';
import { asSentTo } from './decision.sent-version.js';

export function decisionSearchSource(repository: DecisionRepository): SearchSource {
  return {
    kind: 'client_decision',
    recordType: DECISION_RECORD_TYPE,
    find: async (tx, { principal, projectId }, match) => {
      const candidates = await tx
        .select({ id: clientDecisions.id })
        .from(clientDecisions)
        .where(
          and(
            eq(clientDecisions.projectId, projectId),
            match(clientDecisions.ref, storedWords(clientDecisions)),
          ),
        )
        // By creation: the last change of a returned decision is not every reader's to know.
        .orderBy(desc(clientDecisions.createdAt))
        .limit(SEARCH_LIMITS.candidatesReadPerKind);
      const access = decisionAccess(principal, projectId);
      return {
        ids: candidates.map((row) => row.id),
        read: async (ids) => {
          const rows = await repository.named(tx, projectId, ids);
          return rows
            .map((row) => asSentTo(row, principal.orgId))
            .filter((row) => access.mayView(row))
            .map((row) => ({
              id: row.id,
              reference: row.ref,
              titleEn: row.titleEn,
              titleAr: row.titleAr,
              body: [],
              updatedAt: row.readsSentVersion === true ? row.createdAt : row.updatedAt,
            }));
        },
      };
    },
  };
}

/** What the visits of a project prove about its inspection items. */
import { and, eq, isNotNull } from 'drizzle-orm';
import {
  authorityInspectionActions,
  authorityInspections,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  chainOutcome,
  type ChainOutcome,
  type VisitFacts,
  worstOutcome,
} from '../domain/inspection.js';

interface Chain {
  readonly requirementId: string;
  readonly visits: VisitFacts[];
  openActions: number;
}

export async function visitOutcomes(
  tx: TenantTransaction,
  projectId: string,
): Promise<ReadonlyMap<string, ChainOutcome>> {
  const v = authorityInspections;
  const a = authorityInspectionActions;
  const visits = await tx
    .select()
    .from(v)
    .where(and(eq(v.projectId, projectId), isNotNull(v.requirementId)));
  const unclosed = await tx
    .select({ visitId: a.inspectionId, status: a.status })
    .from(a)
    .where(eq(a.projectId, projectId));

  const chains = new Map<string, Chain>();
  const chainOfVisit = new Map<string, Chain>();
  for (const visit of visits) {
    const chain = chains.get(visit.chainRootId) ?? {
      requirementId: visit.requirementId ?? '',
      visits: [],
      openActions: 0,
    };
    chain.visits.push({
      attemptNo: visit.attemptNo,
      // The CHECK constraints keep these columns inside their lists.
      status: visit.status as VisitFacts['status'],
      result: visit.result as VisitFacts['result'],
    });
    chains.set(visit.chainRootId, chain);
    chainOfVisit.set(visit.id, chain);
  }
  for (const { visitId, status } of unclosed) {
    const chain = chainOfVisit.get(visitId);
    if (chain !== undefined && status !== 'closed') chain.openActions += 1;
  }

  const byRequirement = new Map<string, ChainOutcome[]>();
  for (const chain of chains.values()) {
    const outcome = chainOutcome(chain.visits, chain.openActions);
    if (outcome === null) continue;
    byRequirement.set(chain.requirementId, [
      ...(byRequirement.get(chain.requirementId) ?? []),
      outcome,
    ]);
  }
  return new Map(
    [...byRequirement].flatMap(([id, outcomes]) => {
      const worst = worstOutcome(outcomes);
      return worst === null ? [] : [[id, worst] as const];
    }),
  );
}

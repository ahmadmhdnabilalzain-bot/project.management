/** What the visits of a project prove about its inspection items. */
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  attachments,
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
import { reportStateOf } from './report-state.js';

/** A passed visit whose clean report waits to be accepted. */
export interface AwaitingReport {
  readonly visitId: string;
  readonly recordedByUserId: string;
  readonly fileSuppliedByUserId: string;
}

export interface VisitEvidence {
  readonly outcome: ChainOutcome;
  readonly awaiting: readonly AwaitingReport[];
}

interface Chain {
  readonly requirementId: string;
  readonly visits: (VisitFacts & { readonly awaiting: AwaitingReport | null })[];
  openActions: number;
}

export async function visitEvidence(
  tx: TenantTransaction,
  projectId: string,
): Promise<ReadonlyMap<string, VisitEvidence>> {
  const v = authorityInspections;
  const a = authorityInspectionActions;
  const visits = await tx
    .select({ visit: v, fileStatus: attachments.status, fileSupplier: attachments.uploadedBy })
    .from(v)
    .leftJoin(attachments, eq(attachments.id, v.reportAttachmentId))
    .where(and(eq(v.projectId, projectId), isNotNull(v.requirementId)));
  const unclosed = await tx
    .select({ visitId: a.inspectionId, status: a.status })
    .from(a)
    .where(eq(a.projectId, projectId));

  const chains = new Map<string, Chain>();
  const chainOfVisit = new Map<string, Chain>();
  for (const { visit, fileStatus, fileSupplier } of visits) {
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
      report: reportStateOf(fileStatus),
      accepted: visit.acceptedAt !== null,
      awaiting:
        visit.resultRecordedBy === null || fileSupplier === null
          ? null
          : {
              visitId: visit.id,
              recordedByUserId: visit.resultRecordedBy,
              fileSuppliedByUserId: fileSupplier,
            },
    });
    chains.set(visit.chainRootId, chain);
    chainOfVisit.set(visit.id, chain);
  }
  for (const { visitId, status } of unclosed) {
    const chain = chainOfVisit.get(visitId);
    if (chain !== undefined && status !== 'closed') chain.openActions += 1;
  }

  const byRequirement = new Map<string, VisitEvidence[]>();
  for (const chain of chains.values()) {
    const outcome = chainOutcome(chain.visits, chain.openActions);
    if (outcome === null) continue;
    byRequirement.set(chain.requirementId, [
      ...(byRequirement.get(chain.requirementId) ?? []),
      { outcome, awaiting: outcome === 'unaccepted' ? judgedReport(chain) : [] },
    ]);
  }
  return new Map(
    [...byRequirement].flatMap(([id, found]) => {
      const outcome = worstOutcome(found.map((one) => one.outcome));
      const awaiting = found.flatMap((one) => one.awaiting);
      return outcome === null ? [] : [[id, { outcome, awaiting }] as const];
    }),
  );
}

/** The report of the visit that decided an unaccepted chain. */
function judgedReport(chain: Chain): AwaitingReport[] {
  const judged = chain.visits
    .filter((visit) => visit.result !== null && visit.result !== 'not_held')
    .sort((a, b) => b.attemptNo - a.attemptNo)[0];
  return judged?.awaiting == null ? [] : [judged.awaiting];
}

export async function acceptReports(
  tx: TenantTransaction,
  visitIds: readonly string[],
  userId: string,
  at: Date,
): Promise<void> {
  const v = authorityInspections;
  await tx
    .update(v)
    .set({ acceptedAt: at, acceptedBy: userId, updatedBy: userId, updatedAt: at })
    .where(inArray(v.id, [...visitIds]));
}

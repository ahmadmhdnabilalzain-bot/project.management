/** A report as a screen shows it: names for ids, and what the caller may do next. */
import type { InspectionNode, NcrAction, NcrDetail, NcrSummary } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { reachOf, visibilityOf } from '../inspections/inspection.access.js';
import { companyNames, lookup, projectNodes } from '../inspections/inspection.names.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { NcrCostRepository } from './ncr-cost.repository.js';
import { mayOnNcr } from './ncr.access.js';
import { appoints } from './ncr.appointer.js';
import type { StoredNcr } from './ncr.repository.js';
import { checksAgain, companyOfSide, FINISHED_NCR, NCR_RULES } from './ncr.rules.js';

/** The newest inspections looked at for a re-inspection. */
const OPTIONS_LIMIT = 100;

const isSet = (id: string | null): id is string => id !== null;

export type ViewInspections = Pick<InspectionRepository, 'places' | 'find' | 'list'>;
export type ViewCosts = Pick<NcrCostRepository, 'performedBy' | 'partyTypes'>;

/** How reports are summarised, with the names a screen shows. */
export async function naming(
  tx: TenantTransaction,
  projectId: string,
  reports: readonly StoredNcr[],
) {
  const nodes = await projectNodes(tx, projectId);
  const location = lookup(nodes.locations);
  const workPackage = lookup(nodes.workPackages);
  const company = await companyNames(
    tx,
    reports.flatMap((one) =>
      [one.responsibleOrgId, one.issuerOrgId, one.respondingOrgId].filter(isSet),
    ),
  );
  const of = (ncr: StoredNcr): NcrSummary => ({
    id: ncr.id,
    ref: ncr.ref,
    status: ncr.status as NcrSummary['status'],
    severity: ncr.severity as NcrSummary['severity'],
    category: ncr.category,
    disciplineCode: ncr.disciplineCode,
    locationNodeId: ncr.locationNodeId,
    location: location(ncr.locationNodeId),
    responsibleOrgId: ncr.responsibleOrgId,
    responsibleName: company(ncr.responsibleOrgId),
    issuerOrgId: ncr.issuerOrgId,
    causesDelay: ncr.causesDelay,
    delayDaysEstimate: ncr.delayDaysEstimate,
    costState: ncr.costState as NcrSummary['costState'],
    hasCost: ncr.hasCost,
    dueAt: ncr.dueAt?.toISOString() ?? null,
    rowVersion: ncr.rowVersion,
  });
  const optional = <T>(id: string | null, named: (id: string) => T): T | null =>
    id === null ? null : named(id);
  const namesOf = (
    ncr: StoredNcr,
  ): Pick<
    NcrDetail,
    'issuerName' | 'respondingName' | 'workPackage' | 'affectedWorkPackage' | 'affectedLocation'
  > => ({
    issuerName: company(ncr.issuerOrgId),
    respondingName: optional(ncr.respondingOrgId, company),
    workPackage: optional<InspectionNode>(ncr.wbsNodeId, workPackage),
    affectedWorkPackage: optional<InspectionNode>(ncr.affectedWbsNodeId, workPackage),
    affectedLocation: optional<InspectionNode>(ncr.affectedLocationNodeId, location),
  });
  return { of, namesOf };
}

export class NcrViews {
  constructor(
    private readonly inspections: ViewInspections,
    private readonly costs: ViewCosts,
  ) {}

  /** What the state, the caller's company and their rights allow; the command checks it again. */
  actions(principal: Principal, projectId: string, ncr: StoredNcr): NcrAction[] {
    return Object.entries(NCR_RULES).flatMap(([action, rule]) =>
      (rule.from as readonly string[]).includes(ncr.status) &&
      companyOfSide(rule.side, ncr) === principal.orgId &&
      mayOnNcr(principal, projectId, rule.permission, ncr)
        ? [action as NcrAction]
        : [],
    );
  }

  /** The two ways to decide the cost, offered only to whoever the command would accept. */
  async costActions(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    ncr: StoredNcr,
    participantId: string,
  ): Promise<NcrAction[]> {
    const isOpen =
      ncr.status !== 'draft' &&
      !FINISHED_NCR.has(ncr.status) &&
      (ncr.costState === 'pending_decision' || ncr.costState === 'decided');
    // Nobody prices their own report (R-54).
    const mayDecide =
      mayOnNcr(principal, projectId, 'ncr:decide_cost', ncr) && ncr.raisedBy !== principal.userId;
    if (!isOpen || !mayDecide) return [];
    const { responsibleOrgId } = ncr;
    const contracts = await this.costs.performedBy(tx, projectId, responsibleOrgId, participantId);
    if (contracts.length > 0) {
      return contracts.some((one) => one.isCallersToDecide) ? ['decideCost'] : [];
    }
    const types = await this.costs.partyTypes(tx, projectId, responsibleOrgId);
    return appoints(principal, types, ncr) ? ['decideWithoutContract'] : [];
  }

  /** The references of the linked inspections, each only if the caller may see the request. */
  async inspectionRef(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    requestId: string | null,
  ): Promise<string | null> {
    if (requestId === null) return null;
    const request = await this.inspections.find(tx, requestId);
    const isSeen =
      request?.projectId === projectId && visibilityOf(principal, projectId, request) !== 'hidden';
    return isSeen ? request.ref : null;
  }

  async reinspectionOptions(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    ncr: StoredNcr,
  ): Promise<NcrDetail['reinspectionOptions']> {
    const places = await this.inspections.places(tx, projectId);
    const reach = reachOf(principal, projectId, places, 'work');
    const newest = await this.inspections.list(
      tx,
      projectId,
      reach,
      { kind: 'work' },
      OPTIONS_LIMIT,
    );
    const pathOf = new Map(places.map((place) => [place.id, place.path]));
    return newest.flatMap((request) => {
      const locationPath = pathOf.get(request.locationNodeId) ?? null;
      return request.id !== ncr.reinspectionRequestId &&
        checksAgain(ncr, { ...request, locationPath })
        ? [{ id: request.id, ref: request.ref }]
        : [];
    });
  }
}

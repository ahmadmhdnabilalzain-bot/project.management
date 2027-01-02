/** Reading incidents: one file decides who sees which, and nothing private passes through it. */
import type {
  IncidentDetail,
  IncidentList,
  IncidentStatus,
  IncidentSummary,
  InspectionNode,
} from '@pm/contracts';
import { projectNodes } from '../../../platform/database/project-nodes.js';
import type { CompanyName } from '../hse.places.repository.js';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import { may } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import { hseNotFound } from '../hse.errors.js';
import { canReadIncident, handles } from './incident.access.js';
import type { FoundIncident, IncidentRepository, IncidentRow } from './incident.repository.js';
import { seesEveryIncident } from './incident.visibility.js';

/** A company that is not this one: the policy tells own records from others' by it alone. */
const ANOTHER_COMPANY = '00000000-0000-0000-0000-000000000000';

/** Whether the caller works for the company that reported: only it reads more than the shared view. */
const reportedIt = (principal: Principal, incident: IncidentRow): boolean =>
  incident.ownerOrgId === principal.orgId;

/** The name read for a company; every id passed in came from a row that references one. */
const nameIn = (names: ReadonlyMap<string, CompanyName>, organisationId: string): CompanyName => {
  const name = names.get(organisationId);
  if (name === undefined) throw new Error(`No name for organisation ${organisationId}`);
  return name;
};

/** What an answer names besides the record: the companies and the places. */
interface Named {
  readonly companies: ReadonlyMap<string, CompanyName>;
  readonly places: ReadonlyMap<string, InspectionNode>;
}

const placeIn = ({ places }: Named, locationNodeId: string): InspectionNode => {
  const place = places.get(locationNodeId);
  if (place === undefined) throw new Error(`No location node ${locationNodeId}`);
  return place;
};

const summaryOf = (principal: Principal, incident: IncidentRow, named: Named): IncidentSummary => ({
  id: incident.id,
  ref: incident.ref,
  status: incident.status as IncidentSummary['status'],
  occurrenceType: incident.occurrenceType as IncidentSummary['occurrenceType'],
  class: incident.class as IncidentSummary['class'],
  reportedKind: incident.reportedKind as IncidentSummary['reportedKind'],
  occurredAt: incident.occurredAt.toISOString(),
  locationNodeId: incident.locationNodeId,
  ownerOrgId: incident.ownerOrgId,
  ownerName: nameIn(named.companies, incident.ownerOrgId),
  location: placeIn(named, incident.locationNodeId),
  workStopped: incident.workStopped,
  personsInjured: reportedIt(principal, incident) ? incident.personsInjured : null,
  hasCost: incident.hasCost,
  lostDaysTotal: incident.lostDaysTotal,
  workResumedAt: incident.workResumedAt?.toISOString() ?? null,
  closedAt: incident.closedAt?.toISOString() ?? null,
  sharedSummary: incident.sharedSummary,
  summaryLanguage: incident.summaryLanguage as IncidentSummary['summaryLanguage'],
  rowVersion: incident.rowVersion,
});

export class IncidentReads {
  constructor(private readonly repository: IncidentRepository) {}

  /** An incident the caller may see; else `404`. */
  async visible(tx: TenantTransaction, caller: Caller, id: string): Promise<FoundIncident> {
    const { principal, projectId } = caller;
    const incident = await this.repository.find(tx, id);
    if (
      incident?.projectId !== projectId ||
      !canReadIncident(principal, incident, await this.repository.involves(tx, id, principal.orgId))
    ) {
      throw hseNotFound();
    }
    return incident;
  }

  async list(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    filter: {
      readonly status?: IncidentStatus | undefined;
      readonly after?: InstantPosition | undefined;
    },
    limit: number,
  ): Promise<{ items: IncidentList['items']; next: InstantPosition | null }> {
    const rows = await this.repository.list(
      tx,
      projectId,
      await this.reach(tx, principal, projectId),
      filter,
      limit + 1,
    );
    const page = rows.slice(0, limit);
    const named = await this.named(
      tx,
      projectId,
      page.map((row) => row.ownerOrgId),
    );
    return {
      items: page.map((row) => summaryOf(principal, row, named)),
      next: rows.length > limit ? (page.at(-1)?.position ?? null) : null,
    };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<IncidentDetail> {
    return this.full(tx, caller.principal, await this.visible(tx, caller, id));
  }

  /**
   * The report as its writer gets it back. Not every role that reports has `incident:view`, and
   * each reads what it has just written: the command names the record, never the request.
   */
  async written(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    id: string,
  ): Promise<IncidentDetail> {
    const incident = await this.repository.find(tx, id);
    if (incident?.projectId !== projectId) throw hseNotFound();
    return this.full(tx, principal, incident);
  }

  private async named(
    tx: TenantTransaction,
    projectId: string,
    organisationIds: readonly string[],
  ): Promise<Named> {
    const { locations } = await projectNodes(tx, projectId);
    return {
      companies: await this.repository.companyNames(tx, organisationIds),
      places: new Map(locations.map(({ node }) => [node.id, node])),
    };
  }

  private async reach(tx: TenantTransaction, principal: Principal, projectId: string) {
    const places = await this.repository.places(tx, projectId);
    const readableFor = (ownerOrgId: string) =>
      places
        .filter(({ path }) =>
          may(principal, projectId, 'incident:view', { ownerOrgId, locationPath: path }),
        )
        .map((place) => place.id);
    return {
      organisationId: principal.orgId,
      everyIncident: seesEveryIncident(principal),
      ownPlaces: readableFor(principal.orgId),
      otherPlaces: readableFor(ANOTHER_COMPANY),
    };
  }

  private async full(
    tx: TenantTransaction,
    principal: Principal,
    incident: FoundIncident,
  ): Promise<IncidentDetail> {
    const own = reportedIt(principal, incident);
    const every = await this.repository.cases(tx, incident.id);
    // Who works on the incident classifies every case of it (design §3.8); anybody else, who did not
    // report it, reads the cases of its own employees only.
    const cases =
      own || handles(principal, incident, 'incident:investigate')
        ? every
        : every.filter((one) => one.employerOrgId === principal.orgId);
    const named = await this.named(tx, incident.projectId, [
      incident.ownerOrgId,
      ...cases.map((one) => one.employerOrgId),
    ]);
    return {
      ...summaryOf(principal, incident, named),
      wbsNodeId: incident.wbsNodeId,
      summary: own ? incident.summary : null,
      reportedOnBehalfOf: own ? incident.reportedOnBehalfOf : null,
      potentialSeverity: incident.potentialSeverity as IncidentDetail['potentialSeverity'],
      reportedAt: incident.reportedAt.toISOString(),
      reportedBy: own ? incident.reportedBy : null,
      cases: cases.map((one) => ({
        id: one.id,
        caseNo: one.caseNo,
        employerOrgId: one.employerOrgId,
        employerName: nameIn(named.companies, one.employerOrgId),
        tradeId: one.tradeId,
        injuryClass: one.injuryClass as IncidentDetail['cases'][number]['injuryClass'],
        lostDays: one.lostDays,
      })),
    };
  }
}

/** What the form of a report offers: trades, places, companies and rejected inspections. */
import { INSPECTION_LIMITS, type NcrChoices } from '@pm/contracts';
import { decide } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { signingMainContractors } from '../../../platform/parties/acting-main-contractor.js';
import { anywhereResource, reachOf } from '../inspections/inspection.access.js';
import { companyNames, projectNodes } from '../inspections/inspection.names.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import { writableAt } from './ncr.access.js';
import type { NcrRepository } from './ncr.repository.js';
import { RESPONSIBLE_TYPES } from './ncr.rules.js';

const REJECTED_LIMIT = 100;

const NOTHING: NcrChoices = {
  canCreate: false,
  disciplines: [],
  anyDiscipline: false,
  locations: [],
  workPackages: [],
  companies: [],
  mainContractors: [],
  rejectedInspections: [],
};

export class NcrChoiceReads {
  constructor(
    private readonly repository: Pick<NcrRepository, 'parties'>,
    private readonly inspections: Pick<
      InspectionRepository,
      'appointedDisciplines' | 'places' | 'list'
    >,
  ) {}

  async choices(tx: TenantTransaction, { principal, projectId }: Caller): Promise<NcrChoices> {
    const resource = anywhereResource(principal, projectId, 'ncr:create');
    if (decide({ principal, permission: 'ncr:create', resource }).effect !== 'allow') {
      return NOTHING;
    }
    const appointed = await this.inspections.appointedDisciplines(tx, projectId);
    const offered = writableAt(principal, projectId, appointed);
    const nodes = await projectNodes(tx, projectId);
    const locations = nodes.locations
      .filter((one) => one.isNamable)
      .flatMap(({ node, path }) => {
        const only = offered.only(path);
        if (only === undefined) return [node];
        return only.length > 0 ? [{ ...node, only }] : [];
      });
    const parties = await this.repository.parties(tx, projectId, [...RESPONSIBLE_TYPES]);
    const mains = await signingMainContractors(tx, projectId);
    const name = await companyNames(tx, [...parties.map((party) => party.id), ...mains]);
    return {
      canCreate: true,
      disciplines: offered.disciplines,
      anyDiscipline: offered.anyDiscipline,
      locations: locations.slice(0, INSPECTION_LIMITS.choices),
      workPackages: nodes.workPackages
        .filter((one) => one.isNamable)
        .slice(0, INSPECTION_LIMITS.choices)
        .map((one) => one.node),
      companies: parties.map((party) => ({ ...party, ...name(party.id) })),
      mainContractors: mains.map((id) => ({ id, ...name(id) })),
      rejectedInspections: await this.rejected(tx, { principal, projectId }),
    };
  }

  private async rejected(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
  ): Promise<NcrChoices['rejectedInspections']> {
    const places = await this.inspections.places(tx, projectId);
    const reach = reachOf(principal, projectId, places, 'work');
    const filter = { kind: 'work', status: 'rejected' } as const;
    const rows = await this.inspections.list(tx, projectId, reach, filter, REJECTED_LIMIT);
    return rows.map((row) => ({
      id: row.id,
      ref: row.ref,
      disciplineCode: row.disciplineCode,
      locationNodeId: row.locationNodeId,
      wbsNodeId: row.wbsNodeId,
      ownerOrgId: row.ownerOrgId,
    }));
  }
}

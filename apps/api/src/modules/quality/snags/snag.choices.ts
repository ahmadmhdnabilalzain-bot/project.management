/** What the forms of a snag offer the caller: trades, places, and the companies to give work to. */
import { INSPECTION_LIMITS, type SnagChoices } from '@pm/contracts';
import { decide, type Permission } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { signingMainContractors } from '../../../platform/parties/acting-main-contractor.js';
import { anywhereResource } from '../inspections/inspection.access.js';
import { companyNames, projectNodes } from '../inspections/inspection.names.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import { loggableAt } from './snag.access.js';
import { DOING_WORK, isAssigner } from './snag.actions.js';
import type { SnagRepository } from './snag.repository.js';

export class SnagChoiceReads {
  constructor(
    private readonly repository: Pick<SnagRepository, 'workingParties'>,
    private readonly places: Pick<InspectionRepository, 'appointedDisciplines'>,
  ) {}

  async choices(tx: TenantTransaction, caller: Caller): Promise<SnagChoices> {
    const logging = await this.logging(tx, caller);
    return { ...logging, ...(await this.assigning(tx, caller)) };
  }

  private async logging(tx: TenantTransaction, caller: Caller) {
    const { principal, projectId } = caller;
    if (!mayAnywhere(caller, 'snag:create')) {
      return { canLog: false, disciplines: [], anyDiscipline: false, locations: [] };
    }
    const appointed = await this.places.appointedDisciplines(tx, projectId);
    const offered = loggableAt(principal, projectId, appointed);
    const { locations } = await projectNodes(tx, projectId);
    const places = locations
      .filter((one) => one.isNamable)
      .flatMap(({ node, path }) => {
        const only = offered.only(path);
        if (only === undefined) return [node];
        return only.length > 0 ? [{ ...node, only }] : [];
      });
    return {
      canLog: true,
      disciplines: offered.disciplines,
      anyDiscipline: offered.anyDiscipline,
      locations: places.slice(0, INSPECTION_LIMITS.choices),
    };
  }

  private async assigning(tx: TenantTransaction, caller: Caller) {
    const { principal, projectId } = caller;
    if (!isAssigner(principal) || !mayAnywhere(caller, 'snag:assign')) {
      return { companies: [], mainContractors: [] };
    }
    const parties = await this.repository.workingParties(tx, projectId, [...DOING_WORK]);
    const mains = await signingMainContractors(tx, projectId);
    const name = await companyNames(tx, [...parties.map((party) => party.id), ...mains]);
    return {
      companies: parties.map((party) => ({ ...party, ...name(party.id) })),
      mainContractors: mains.map((id) => ({ id, ...name(id) })),
    };
  }
}

function mayAnywhere({ principal, projectId }: Caller, permission: Permission): boolean {
  const resource = anywhereResource(principal, projectId, permission);
  return decide({ principal, permission, resource }).effect === 'allow';
}

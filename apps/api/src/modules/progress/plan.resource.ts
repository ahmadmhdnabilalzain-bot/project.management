import type { ResourceContext } from '@pm/policy';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';
import type { Database } from '../../platform/database/database.js';
import { ProgressCommandError } from './progress.errors.js';
import type { ProgressRepository } from './progress.repository.js';

/**
 * What the policy decides on for the weights and the baseline programme. They are records of the
 * whole project and belong to the main contractor, so its participant company is named as the
 * owner: the own-company limit then refuses every other contractor (RULINGS §28).
 */
export function planResourceOf(
  tenantId: string,
  projectId: string,
  ownerOrgId: string,
  resourceType: 'progress_plan' | 'milestone' = 'progress_plan',
): ResourceContext {
  return {
    tenantId,
    projectId,
    ownerOrgId,
    resourceType,
    dimensions: 'none',
  };
}

export interface PlanParties {
  /** False: the caller takes no part in the project (RULINGS §15), so it answers "not found". */
  readonly participates: boolean;
  readonly mainContractors: readonly string[];
}

export type PlanPartiesLoader = (
  tenantId: string,
  projectId: string,
  orgId: string,
) => Promise<PlanParties>;

let loadParties: PlanPartiesLoader | undefined;

/** Handed over by the module at start-up. Until then every route answers "not found". */
export function setPlanLoader(loader: PlanPartiesLoader | undefined): void {
  loadParties = loader;
}

export function planPartiesLoader(
  database: Pick<Database, 'withScope'>,
  repository: ProgressRepository,
): PlanPartiesLoader {
  return (tenantId, projectId, orgId) =>
    database.withScope({ tenantId, projectId }, async (tx) => {
      if ((await repository.participation(tx, projectId, orgId)) === 'none') {
        return { participates: false, mainContractors: [] };
      }
      return {
        participates: true,
        mainContractors: await repository.mainContractors(tx, projectId),
      };
    });
}

/** The parties of a project for a resolver; `undefined` until the module has started. */
export function loadPlanParties(
  tenantId: string,
  projectId: string,
  orgId: string,
): Promise<PlanParties | undefined> {
  return loadParties === undefined
    ? Promise.resolve(undefined)
    : loadParties(tenantId, projectId, orgId);
}

const mainContractorResource =
  (resourceType: 'progress_plan' | 'milestone'): ResourceResolver =>
  async (request) => {
    const principal = getRequestPrincipal(request);
    const parsed = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
    if (principal === undefined || !parsed.success || loadParties === undefined) return undefined;
    const parties = await loadParties(principal.tenantId, parsed.data, principal.orgId);
    if (!parties.participates) return undefined;
    const [first] = parties.mainContractors;
    if (first === undefined) {
      throw new ProgressCommandError('noMainContractor', 'The project has no main contractor.');
    }
    // With more than one main contractor each of them passes: the caller's own company is named.
    const owner = parties.mainContractors.includes(principal.orgId) ? principal.orgId : first;
    return planResourceOf(principal.tenantId, parsed.data, owner, resourceType);
  };

export const planResource = mainContractorResource('progress_plan');

/** The milestones: kept by the main contractor, of the whole project like the programme. */
export const milestoneResource = mainContractorResource('milestone');

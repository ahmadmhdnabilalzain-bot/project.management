import type { Principal, ResourceContext } from '@pm/policy';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';
import { loadPlanParties } from '../plan.resource.js';
import { ProgressCommandError } from '../progress.errors.js';

/**
 * A report is the sealed record of the whole project (design §6.2). It is the main contractor's:
 * a contractor that is not a main contractor gets "not found", whatever its role says.
 * Subcontractors have no login (L-061).
 */
export const progressReportResource: ResourceResolver = async (request) => {
  const principal = getRequestPrincipal(request);
  const parsed = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !parsed.success) return undefined;
  return reportOf(principal, parsed.data);
};

/** The reports of a project as the policy sees them to `principal`; `undefined`: not found. */
export async function reportOf(
  principal: Principal,
  projectId: string,
): Promise<ResourceContext | undefined> {
  const parties = await loadPlanParties(principal.tenantId, projectId, principal.orgId);
  if (!parties?.participates) return undefined;
  const [first] = parties.mainContractors;
  if (first === undefined) {
    throw new ProgressCommandError('noMainContractor', 'The project has no main contractor.');
  }
  const isMain = parties.mainContractors.includes(principal.orgId);
  if (principal.partyType === 'contractor' && !isMain) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: isMain ? principal.orgId : first,
    resourceType: 'progress_report',
    dimensions: 'none',
  };
}

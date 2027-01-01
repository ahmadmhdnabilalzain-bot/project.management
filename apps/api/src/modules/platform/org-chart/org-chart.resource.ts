import type { ResourceContext } from '@pm/policy';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';

/** A seat of one company, as the policy sees it: no trade and no area. */
export function seatResource(
  principal: { readonly tenantId: string; readonly orgId: string },
  projectId: string,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    resourceType: 'project_position',
    dimensions: 'none',
  };
}

/**
 * The route asks whether the caller's roles give the permission at all, for its own company. Which
 * company's seats it may change is decided in the service.
 */
export const orgChartResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !projectId.success) return undefined;
  return seatResource(principal, projectId.data);
};

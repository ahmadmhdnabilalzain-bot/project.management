import type { Principal, ResourceContext } from '@pm/policy';
import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';
import { responsibilityIdSchema } from '@pm/contracts';

/**
 * A row belongs to the project, not to a company or a place: the party is checked in the service.
 * No role's discipline or location limit applies (`TYPES_WITHOUT_DIMENSIONS`).
 */
export const responsibilityContext = (
  principal: Principal,
  projectId: string,
): ResourceContext => ({
  tenantId: principal.tenantId,
  projectId,
  ownerOrgId: principal.orgId,
  assignedOrgId: principal.orgId,
  resourceType: 'responsibility_row',
  dimensions: 'none',
});

export const responsibilityResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = responsibilityIdSchema.safeParse(
    (request.params as { projectId?: unknown }).projectId,
  );
  if (principal === undefined || !projectId.success) return undefined;
  return responsibilityContext(principal, projectId.data);
};

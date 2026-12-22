import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';
import { idParamSchema } from './responsibility.contract.js';

/**
 * A row belongs to the project, not to a company or a place: the party is checked in the service.
 * No role's discipline or location limit applies (`TYPES_WITHOUT_DIMENSIONS`).
 */
export const responsibilityResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = idParamSchema.safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !projectId.success) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId: projectId.data,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    resourceType: 'responsibility_row',
    dimensions: 'none',
  };
};

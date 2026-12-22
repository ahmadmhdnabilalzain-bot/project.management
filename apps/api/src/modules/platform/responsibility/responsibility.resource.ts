import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';
import { idParamSchema } from './responsibility.contract.js';

/** A row belongs to the project, not to a company or a place: the party is checked in the service. */
export const responsibilityResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = idParamSchema.safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !projectId.success) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId: projectId.data,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
  };
};


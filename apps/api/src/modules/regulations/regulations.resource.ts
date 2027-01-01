import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The project is the resource: the reference is read by the members of a project. It has no trade
 * and no area, so a role limited to some (a resident engineer) reads it too (RULINGS §15).
 */
export const projectReference: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    resourceType: 'code_basis_reference',
    dimensions: 'none',
  };
};

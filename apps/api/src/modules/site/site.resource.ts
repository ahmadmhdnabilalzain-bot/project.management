import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * Site settings and weather belong to the project, not to one organisation, discipline or
 * location. The caller's organisation is given as the owner so that an own-organisation role
 * can read what everyone on site shares. Roles narrowed by discipline or location are refused:
 * the policy fails closed on a record that has neither.
 */
export const siteResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) {
    return undefined;
  }
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

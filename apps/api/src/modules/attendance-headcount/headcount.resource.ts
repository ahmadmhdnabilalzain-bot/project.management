import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The resource of the headcount: a count over the whole project, so no role's discipline or
 * location limit applies to it (`TYPES_WITHOUT_DIMENSIONS`). It names nobody.
 */
export const headcountResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) {
    return undefined;
  }
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    resourceType: 'attendance_headcount',
    dimensions: 'none',
  };
};

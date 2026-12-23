import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The project, with the caller's own organisation as the owner: the list holds only what row
 * security grants that organisation, so there is no other owner to load.
 */
export const attendanceEventsResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) {
    return undefined;
  }
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The dashboard is the caller's own view of a project, so no discipline or location limit applies
 * to opening it (`TYPES_WITHOUT_DIMENSIONS`). Each widget asks for its own permission on top, and
 * each source applies the limits to its records.
 */
export const dashboardResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !projectId.success) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId: projectId.data,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    resourceType: 'dashboard',
    dimensions: 'none',
  };
};

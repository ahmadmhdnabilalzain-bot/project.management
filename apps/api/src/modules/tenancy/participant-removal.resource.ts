import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * Ending an appointment is an act on the whole project, so the discipline and location limits of a
 * role do not apply. Who hosts the project is checked by the service and again by the database.
 */
export const removalResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !projectId.success) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId: projectId.data,
    ownerOrgId: principal.orgId,
    resourceType: 'participant',
    dimensions: 'none',
  };
};

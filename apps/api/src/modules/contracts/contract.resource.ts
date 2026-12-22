import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';
import { z } from 'zod';

const uuid = z.uuid();

/**
 * A contract write is decided on the caller's own side of the project; which contract it is, and
 * whether the caller is its employer, the service and the database settle.
 */
export const registerResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = uuid.safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : { tenantId: principal.tenantId, projectId: projectId.data, ownerOrgId: principal.orgId };
};

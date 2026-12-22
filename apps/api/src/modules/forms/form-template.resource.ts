import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * Form definitions and their tenant-wide versions belong to the tenant, not to a project, so
 * only a role held for the whole tenant reaches them. Whether a record exists is answered by
 * the service, which reads it under the tenant's row security.
 */
export const formTemplateResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  return principal === undefined
    ? undefined
    : { tenantId: principal.tenantId, ownerOrgId: principal.orgId };
};

/** The forms a project uses: the project is the resource. */
export const projectFormsResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  return principal === undefined || projectId === undefined
    ? undefined
    : { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

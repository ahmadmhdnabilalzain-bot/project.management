import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The installation's AI settings belong to the host: `tenant_admin` is a host-only role, so a
 * company without it is not named as the owner and is refused.
 */
export const installationAiSettings: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  const { company } = request;
  const host = company?.roles.includes('tenant_admin') === true;
  return { tenantId: principal.tenantId, ...(host ? { ownerOrgId: company.orgId } : {}) };
};

export const projectAiSettings: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !projectId.success) return undefined;
  return { tenantId: principal.tenantId, projectId: projectId.data, ownerOrgId: principal.orgId };
};

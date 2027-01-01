import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The AI switches belong to the host: `tenant_admin` is a host-only role, so a company without it
 * is not named as the owner and is refused. No project is named to the policy, also for a
 * project's switch: a company role adds nothing on a record of a project (RULINGS 32), so what is
 * judged is the installation's setting, and the service looks the project up in the tenant.
 */
export const installationAiSettings: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  const { company } = request;
  const host = company?.roles.includes('tenant_admin') === true;
  return { tenantId: principal.tenantId, ...(host ? { ownerOrgId: company.orgId } : {}) };
};

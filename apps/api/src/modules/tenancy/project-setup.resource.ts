import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The register of projects belongs to the host company, like the register of companies. No
 * project is named to the policy: a company role adds nothing on a record of a project
 * (RULINGS 15), so what is judged here is the host's register. Only the host's administrator and
 * auditor are given an owning company; every other caller, a guest's administrator included, is
 * refused.
 */
export const projectRegisterResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  const { company } = request;
  // Both are host-only roles: `companyRolesFor` drops them for a guest company.
  const isHost =
    company?.roles.includes('tenant_admin') === true ||
    company?.roles.includes('read_only_auditor') === true;
  return { tenantId: principal.tenantId, ...(isHost ? { ownerOrgId: company.orgId } : {}) };
};

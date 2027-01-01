import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The register of projects. No project is named to the policy: a company role adds nothing on a
 * record of a project (RULINGS 15), so what is judged here is the register. The host's
 * administrator and auditor, and a guest company's administrator, are given an owning company;
 * every other caller is refused. What a guest's administrator sees and changes is limited to
 * their own company in `ProjectSetupService` (RULINGS 32).
 */
export const projectRegisterResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  const { company } = request;
  // Both are host-only roles: `companyRolesFor` drops them for a guest company.
  const sees =
    company !== undefined &&
    (company.roles.includes('tenant_admin') ||
      company.roles.includes('read_only_auditor') ||
      // A guest company's administrator: the service shows and changes its own rows only.
      (!company.hostTenant && company.roles.includes('organisation_admin')));
  return { tenantId: principal.tenantId, ...(sees ? { ownerOrgId: company.orgId } : {}) };
};

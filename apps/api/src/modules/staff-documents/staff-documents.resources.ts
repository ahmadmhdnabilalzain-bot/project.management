import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * Reference data belongs to the tenant, not to a project or a company.
 *
 * Reading: the caller's own organisation is named, so an organisation role limited to its own
 * organisation (`organisation_admin` on the matrix) may read the shared reference data.
 */
export const readReference: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  return { tenantId: principal.tenantId, ownerOrgId: principal.orgId };
};

/**
 * Writing the alert defaults: they belong to the installation, so only the host's `tenant_admin`
 * is given an owning organisation; everyone else is refused (404). `organisation_admin` holds
 * `compliance_settings:edit` for their own organisation's settings, and must never reach these,
 * in a guest company or in the host's.
 *
 * The matrix and the types use `readReference` for writes too: only `tenant_admin` holds their
 * `edit` permission (pinned by `reference-permissions.test.ts`). A refused write there answers 403
 * to whoever may read the list and 404 to everyone else (`@CompanyRoute({ visibleTo })`).
 */
export const writeTenantSettings: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  // `tenant_admin` is a host-only role: `companyRolesFor` drops it for a guest company.
  const { company } = request;
  const host = company?.roles.includes('tenant_admin') === true;
  return { tenantId: principal.tenantId, ...(host ? { ownerOrgId: company.orgId } : {}) };
};

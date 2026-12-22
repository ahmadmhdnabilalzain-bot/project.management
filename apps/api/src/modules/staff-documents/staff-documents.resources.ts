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
 * Writing the alert defaults: NO owning organisation, so every role limited to its own
 * organisation is refused (404). A guest `organisation_admin` holds `compliance_settings:edit`
 * for their own organisation's settings; it must never reach the tenant's.
 *
 * The matrix and the types use `readReference` for writes too: only `tenant_admin` holds their
 * `edit` permission (pinned by `reference-permissions.test.ts`), so everyone else gets 403.
 */
export const writeTenantSettings: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  return { tenantId: principal.tenantId };
};

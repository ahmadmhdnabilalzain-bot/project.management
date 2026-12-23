import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The members of a company belong to it. The session source has already answered 404 for an
 * `organisationId` in the path that is not the chosen company.
 */
export const companyMembersResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  return principal === undefined
    ? undefined
    : { tenantId: principal.tenantId, ownerOrgId: principal.orgId };
};

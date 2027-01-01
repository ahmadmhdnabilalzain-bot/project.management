import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * The papers of one company: the path names it. The company decision answers 404 for any other
 * company than the one the caller acts for, and row security shows no other company's rows.
 */
export const companyPapers: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { organisationId } = request.params as { organisationId?: string };
  if (principal === undefined || organisationId === undefined) return undefined;
  return { tenantId: principal.tenantId, ownerOrgId: organisationId };
};

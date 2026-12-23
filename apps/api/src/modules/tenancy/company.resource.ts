import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';
import { companyIdParamSchema } from './company.contract.js';

/** The register itself: a list, or a new company. The policy decides who reaches it. */
export const companyRegisterResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  return principal === undefined
    ? undefined
    : { tenantId: principal.tenantId, ownerOrgId: principal.orgId };
};

/**
 * One company named in the path, and everything about who may sign in for it. The policy lets a
 * company's own roles reach it, and the host's administrator any company. A company that does not
 * exist is answered by the service, with the same 404.
 */
export const namedCompanyResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { companyId } = request.params as { companyId?: string };
  const named = companyIdParamSchema.safeParse(companyId);
  return principal === undefined || !named.success
    ? undefined
    : { tenantId: principal.tenantId, ownerOrgId: named.data };
};

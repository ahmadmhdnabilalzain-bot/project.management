import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal, type PrincipalRequest } from '../../platform/authz/index.js';
import type { PeopleActor } from './services/company-access.js';

/** Who is acting on a company route. The guard has answered 401 and 404 before a handler runs. */
export function actorOf(request: FastifyRequest): PeopleActor {
  const { company } = request as FastifyRequest & PrincipalRequest;
  const principal = getRequestPrincipal(request);
  if (principal === undefined) throw new Error('A company route has no principal.');
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    orgId: principal.orgId,
    // `tenant_admin` is a host-only role: `companyRolesFor` drops it for a guest company.
    isHostAdmin: company?.roles.includes('tenant_admin') === true,
    isHostCompany: company?.hostTenant === true,
  };
}

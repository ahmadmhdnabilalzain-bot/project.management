import { decide, type Principal } from '@pm/policy';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

const firstOf = (list: 'all' | readonly string[] | undefined): string | undefined =>
  list === 'all' ? undefined : list?.[0];

/** The trade and the place to name so that an assignment is judged inside its own limits. */
function limitsOf({ disciplines, locationPrefixes }: Principal['assignments'][number]) {
  const discipline = firstOf(disciplines);
  const locationPath = firstOf(locationPrefixes);
  return {
    ...(discipline === undefined ? {} : { discipline }),
    ...(locationPath === undefined ? {} : { locationPath }),
  };
}

/**
 * The code basis is the project's, not one trade's or building's: every member of the project reads
 * it, so a role limited to a trade is judged inside that limit.
 */
export const codeBasisOfProject: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  const base = {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
  };
  const candidates = principal.assignments.map((assignment) => ({
    ...base,
    ...limitsOf(assignment),
  }));
  return (
    candidates.find(
      (resource) =>
        decide({ principal, permission: 'code_basis:view', resource }).effect === 'allow',
    ) ??
    candidates[0] ??
    base
  );
};

/** Only the host's administrator records it: a company role, as for the AI switches. */
export const codeBasisOfInstallation: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  const { company } = request;
  const host = company?.roles.includes('tenant_admin') === true;
  return { tenantId: principal.tenantId, ...(host ? { ownerOrgId: company.orgId } : {}) };
};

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

/**
 * The chat is the person's own, on the project that is open: every seat that holds
 * `ai_assistant:use` asks, and what it reads is decided by each module's own rules. A person's
 * roles can be limited differently, so each is judged by its own limits and any one of them will do.
 */
export const projectAssistant: ResourceResolver = (request) => {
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
        decide({ principal, permission: 'ai_assistant:use', resource }).effect === 'allow',
    ) ??
    candidates[0] ??
    base
  );
};

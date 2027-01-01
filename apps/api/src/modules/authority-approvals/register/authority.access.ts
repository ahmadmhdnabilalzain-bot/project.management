/**
 * Who may do what on the register. The permissions come from `@pm/policy`; which company acts comes
 * from the session. The rules are those of design §3.1, in one place.
 */
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';

export interface Caller {
  readonly principal: Principal;
  readonly projectId: string;
}

/** A requirement names no trade and no place, so the caller's own company stands as its owner. */
export function registerResource(principal: Principal, projectId: string): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    makerUserIds: [],
  };
}

export const may = ({ principal, projectId }: Caller, permission: Permission): boolean =>
  decide({ principal, permission, resource: registerResource(principal, projectId) }).effect ===
  'allow';

/** The project administrator of the hosting organisation (L-043): sets facts and obtainers. */
export const isHostAdmin = (caller: Caller): boolean =>
  caller.principal.hostTenant === true && may(caller, 'project:edit');

const isMainContractor = ({ principal }: Caller): boolean =>
  principal.partyTypeId === 'main_contractor';

/** May this company file the certificate of an item (design §2.4, "The upload rule"). */
export const isResponsibleParty = (caller: Caller, obtainedByOrgId: string | null): boolean =>
  caller.principal.hostTenant === true ||
  isMainContractor(caller) ||
  obtainedByOrgId === caller.principal.orgId;

/** The host's administrator, or a member of the obtaining company who may edit approvals. */
export const speaksFor = (caller: Caller, obtainedByOrgId: string | null): boolean =>
  isHostAdmin(caller) || (obtainedByOrgId === caller.principal.orgId && may(caller, 'noc:edit'));

/** No route here names a trade or a place, so every route asks about the same resource. */
export const registerRoute: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : registerResource(principal, projectId.data);
};

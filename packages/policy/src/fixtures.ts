import type { RoleId } from './generated/role-grants.js';
import type { PartyType, Principal, ResourceContext, RoleAssignment } from './model.js';

export const TENANT = 'tenant-1';
export const PROJECT = 'project-1';
export const ORG = 'org-contractor';

export function assignment(roleId: RoleId, extra: Partial<RoleAssignment> = {}): RoleAssignment {
  return { roleId, scope: { level: 'project', projectId: PROJECT }, ...extra };
}

export function principal(
  assignments: readonly RoleAssignment[],
  partyType: PartyType = 'contractor',
  extra: Partial<Principal> = {},
): Principal {
  return { userId: 'user-1', tenantId: TENANT, orgId: ORG, partyType, assignments, ...extra };
}

type Loose<T> = { [K in keyof T]?: T[K] | undefined };

/** Builds a resource; a key given as `undefined` is removed, to model a missing attribute. */
export function resource(extra: Loose<ResourceContext> = {}): ResourceContext {
  const merged: Loose<ResourceContext> = {
    tenantId: TENANT,
    projectId: PROJECT,
    ownerOrgId: ORG,
    ...extra,
  };
  return Object.fromEntries(
    Object.entries(merged).filter(([, value]) => value !== undefined),
  ) as unknown as ResourceContext;
}

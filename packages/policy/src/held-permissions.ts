import {
  exceedsPartyCeiling,
  grants,
  isAllowedWhileSuspended,
  partyOk,
  roleOf,
  scopeApplies,
  scopeMarkFailure,
  split,
} from './decision-rules.js';
import { PERMISSIONS, type Permission } from './generated/catalogue.js';
import type { Principal, RoleAssignment } from './model.js';

function holds(principal: Principal, assignment: RoleAssignment, permission: Permission): boolean {
  const role = roleOf(assignment);
  return (
    role !== undefined &&
    grants(assignment, permission) &&
    partyOk(role, principal) &&
    !exceedsPartyCeiling(principal, role, permission) &&
    scopeMarkFailure(assignment, permission) === null &&
    !(role.conditions[permission] ?? []).includes('A9')
  );
}

function heldWithin(
  principal: Principal,
  where: { readonly tenantId: string; readonly projectId?: string },
): Permission[] {
  const here = principal.assignments.filter((assignment) => scopeApplies(assignment, where));
  const denied = new Set<string>(here.flatMap((assignment) => assignment.deny ?? []));
  return PERMISSIONS.filter(
    (permission) =>
      (principal.suspended !== true || isAllowedWhileSuspended(split(permission).action)) &&
      !denied.has(permission) &&
      here.some((assignment) => holds(principal, assignment, permission)),
  );
}

/**
 * The permissions a principal holds on a project before any record is known, for showing or
 * hiding screens and actions. It applies grants, party, scope, suspension and explicit denies,
 * not the record conditions, so it may list an action `decide` refuses on a given record.
 * It is never an authorisation: every request is still decided.
 */
export function heldPermissions(principal: Principal, projectId: string): Permission[] {
  return heldWithin(principal, { tenantId: principal.tenantId, projectId });
}

/** The same outside any project: only assignments of tenant scope apply. */
export function heldAtCompany(principal: Principal): Permission[] {
  return heldWithin(principal, { tenantId: principal.tenantId });
}

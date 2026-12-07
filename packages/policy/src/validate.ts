import { ROLE_GRANTS } from './generated/role-grants.js';
import { parseLocationPath } from './location.js';
import type { RoleAssignment } from './model.js';

/**
 * Checks a role assignment before it is stored. Returns human-readable issues,
 * empty when valid. `decide` also fails closed on an invalid prefix, but the
 * assignment should be rejected here so the mistake is visible.
 *
 * Project-wide access is the project scope itself (`scope.level === 'project'`);
 * a location prefix can never express "everything".
 */
export function validateAssignment(assignment: RoleAssignment): readonly string[] {
  const role = Object.hasOwn(ROLE_GRANTS, assignment.roleId)
    ? ROLE_GRANTS[assignment.roleId]
    : undefined;
  const missing = [
    role?.abac.includes('A3') === true && (assignment.disciplines ?? []).length === 0
      ? `disciplines: role ${assignment.roleId} carries A3, so at least one discipline is required`
      : undefined,
    role?.abac.includes('A4') === true && (assignment.locationPrefixes ?? []).length === 0
      ? `locationPrefixes: role ${assignment.roleId} carries A4, so at least one location prefix is required`
      : undefined,
  ].filter((issue): issue is string => issue !== undefined);
  const invalid = (assignment.locationPrefixes ?? [])
    .filter((prefix) => parseLocationPath(prefix) === undefined)
    .map(
      (prefix) =>
        `locationPrefixes: ${JSON.stringify(prefix)} is not a valid location path (needs a leading slash and non-empty, non-dot segments; the root is not allowed)`,
    );
  return [...missing, ...invalid];
}

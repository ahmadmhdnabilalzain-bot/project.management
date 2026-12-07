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
  return (assignment.locationPrefixes ?? [])
    .filter((prefix) => parseLocationPath(prefix) === undefined)
    .map(
      (prefix) =>
        `locationPrefixes: ${JSON.stringify(prefix)} is not a valid location path (needs a leading slash and non-empty, non-dot segments; the root is not allowed)`,
    );
}

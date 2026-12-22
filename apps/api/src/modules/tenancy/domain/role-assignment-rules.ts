import type { AbacConditions } from '@pm/contracts';
import { ROLE_IDS, type RoleId, validateAssignment } from '@pm/policy';
import { referenceInvalid, TENANCY_RULES, TenancyRuleError } from './tenancy.errors.js';

const ROLES: ReadonlySet<string> = new Set(ROLE_IDS);
const isRoleId = (key: string): key is RoleId => ROLES.has(key);

/**
 * Refuses an assignment the policy would later deny in silence: a role that carries A3 or A4
 * without its list, or a location that is not a live location of the project.
 */
export function assertRoleAssignable(
  roleKey: string,
  projectId: string,
  { disciplines, locations }: AbacConditions,
  locationPaths: ReadonlyMap<string, string>,
): void {
  if (Array.isArray(locations) && locations.some((id) => !locationPaths.has(id))) {
    throw referenceInvalid('location');
  }
  if (!isRoleId(roleKey)) return;
  const prefixes = Array.isArray(locations)
    ? locations.flatMap((id) => locationPaths.get(id) ?? [])
    : locations;
  const issues = validateAssignment({
    roleId: roleKey,
    scope: { level: 'project', projectId },
    ...(disciplines === undefined ? {} : { disciplines }),
    ...(prefixes === undefined ? {} : { locationPrefixes: prefixes }),
  });
  if (issues.length > 0) {
    throw new TenancyRuleError(
      TENANCY_RULES.roleConditionsIncomplete,
      // The stored and submitted field is `locations`; the policy calls its paths prefixes.
      issues.map((issue) => issue.replace(/^locationPrefixes/, 'locations')).join('; '),
    );
  }
}

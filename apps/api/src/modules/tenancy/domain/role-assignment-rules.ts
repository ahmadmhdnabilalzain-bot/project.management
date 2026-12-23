import type { AbacConditions } from '@pm/contracts';
import { ROLE_IDS, type RoleId, validateAssignment, isCompanyRole } from '@pm/policy';
import { referenceInvalid, TENANCY_RULES, TenancyRuleError } from './tenancy.errors.js';

const ROLES: ReadonlySet<string> = new Set(ROLE_IDS);
const isRoleId = (key: string): key is RoleId => ROLES.has(key);

/** Nobody gives a role to themselves or takes one away (threat T-03). */
export function requireNotSelf(
  { actorUserId }: { readonly actorUserId: string | null },
  subjectUserId: string,
): void {
  if (actorUserId === subjectUserId) {
    throw new TenancyRuleError(TENANCY_RULES.ownRole, 'You cannot change your own roles.');
  }
}

/** A role of the role list that is held on a project seat; anything else is refused. */
export function requireSeatRole(roleKey: string): RoleId {
  if (isCompanyRole(roleKey)) {
    throw new TenancyRuleError(
      TENANCY_RULES.companyRole,
      'This role is held in a company, not on a project.',
    );
  }
  if (!isRoleId(roleKey)) {
    throw new TenancyRuleError(TENANCY_RULES.unknownRole, 'There is no role of this name.');
  }
  return roleKey;
}

/**
 * Refuses an assignment the policy would later deny in silence: a role it does not know, a role
 * that carries A3 or A4 without its list, or a location that is not a live location of the project.
 */
export function assertRoleAssignable(
  roleKey: string,
  projectId: string,
  { disciplines, locations }: AbacConditions,
  locationPaths: ReadonlyMap<string, string>,
): void {
  const roleId = requireSeatRole(roleKey);
  if (Array.isArray(locations) && locations.some((id) => !locationPaths.has(id))) {
    throw referenceInvalid('location');
  }
  const prefixes = Array.isArray(locations)
    ? locations.flatMap((id) => locationPaths.get(id) ?? [])
    : locations;
  const issues = validateAssignment({
    roleId,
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

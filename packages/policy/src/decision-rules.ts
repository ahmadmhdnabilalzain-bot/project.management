import {
  PARTY_CEILING_RESOURCES,
  PARTY_CEILINGS,
  PERMISSION_SCOPES,
  PERMISSIONS,
  type Permission,
} from './generated/catalogue.js';
import {
  PARTY_TYPE_CLASSES,
  PARTY_TYPE_EXCLUSIONS,
  PARTY_TYPE_NARROWING,
  UNNARROWED_PARTY_TYPES,
} from './party-narrowing.js';
import { ROLE_GRANTS } from './generated/role-grants.js';
import { type Principal, ReasonCode, type ResourceContext, type RoleAssignment } from './model.js';
import { isWithinPrefix } from './location.js';
import type { RoleDefinition } from './types.js';

export const KNOWN = new Set<string>(PERMISSIONS);
export const READ_ACTIONS = new Set(['view', 'read', 'query']);

/** Order matters: a later failure means the assignment got further, so it is the better explanation. */
const STAGES = [
  ReasonCode.NoGrant,
  ReasonCode.PartyCeiling,
  ReasonCode.PartyTypeRequired,
  ReasonCode.TenantScopeRequired,
  ReasonCode.GroupScopeUnsupported,
  ReasonCode.OperatorPlaneOnly,
  ReasonCode.OutOfScope,
  ReasonCode.PartyRoleMismatch,
  ReasonCode.OrgMismatch,
  ReasonCode.DisciplineMismatch,
  ReasonCode.LocationOutOfScope,
  ReasonCode.ConfidentialNotListed,
  ReasonCode.CrewUnavailable,
  ReasonCode.NotOwner,
  ReasonCode.NotPresenter,
  ReasonCode.SeparationOfDuties,
  ReasonCode.WorkflowNotAssigned,
  ReasonCode.WorkflowLocked,
] as const;
export type Failure = (typeof STAGES)[number];
export const stageOf = (f: Failure): number => STAGES.indexOf(f);

export function split(permission: string): { resource: string; action: string } {
  const index = permission.indexOf(':');
  return { resource: permission.slice(0, index), action: permission.slice(index + 1) };
}

/** A role id that is not in the generated table (corrupt data) grants nothing. */
export function roleOf(assignment: RoleAssignment): RoleDefinition | undefined {
  return Object.hasOwn(ROLE_GRANTS, assignment.roleId) ? ROLE_GRANTS[assignment.roleId] : undefined;
}

export function grants(assignment: RoleAssignment, permission: string): boolean {
  return (
    (roleOf(assignment)?.permissions as readonly string[] | undefined)?.includes(permission) ??
    false
  );
}

/** The permission that lets a principal see a record of the same resource, if the catalogue has one. */
export function visibilityPermission(permission: Permission): Permission | undefined {
  const { resource } = split(permission);
  return ['view', 'read']
    .map((action) => `${resource}:${action}`)
    .find((candidate): candidate is Permission => KNOWN.has(candidate));
}

export function scopeApplies(assignment: RoleAssignment, resource: ResourceContext): boolean {
  if (assignment.scope.level === 'tenant') return true;
  return resource.projectId !== undefined && resource.projectId === assignment.scope.projectId;
}

/**
 * The built-in host-tenant templates are not party roles, so no ceiling applies to them (spec 01
 * 3.4.1). Identity, not id or parties: a custom role keeps the ceiling of the host's party class.
 */
function isBuiltInHostRole(role: RoleDefinition): boolean {
  return (
    role.parties.every((party) => party === 'host_tenant') &&
    Object.values<RoleDefinition>(ROLE_GRANTS).includes(role)
  );
}

/**
 * Spec 01 3.4.1: a party can never receive an action outside its template, whatever a
 * role grants. Applies to the four party types and only to resources with a 3.4.1 row.
 */
export function exceedsPartyCeiling(
  principal: Principal,
  role: RoleDefinition,
  permission: Permission,
): boolean {
  if (principal.hostTenant === true && isBuiltInHostRole(role)) return false;
  if (!PARTY_CEILING_RESOURCES.includes(split(permission).resource)) return false;
  // The ceiling is that of the principal's party class. Classes are data, never listed here.
  const ceilings: Readonly<Record<string, readonly string[]>> = PARTY_CEILINGS;
  if (!Object.hasOwn(ceilings, principal.partyType)) return false;
  if (!(ceilings[principal.partyType]?.includes(permission) ?? false)) return true;
  if (isExcludedForPartyType(principal, permission)) return true;
  return exceedsPartyTypeNarrowing(principal, permission);
}

/** The id is in spec 01 3.7 and belongs to the principal's class. */
function isKnownPartyType({ partyTypeId: id, partyType }: Principal): boolean {
  return (
    id !== undefined &&
    Object.hasOwn(PARTY_TYPE_CLASSES, id) &&
    PARTY_TYPE_CLASSES[id] === partyType
  );
}

/**
 * A permission that some party type never holds needs a known type: a missing field must not
 * read as "not excluded".
 */
export function lacksRequiredPartyType(principal: Principal, permission: Permission): boolean {
  const gated = Object.values(PARTY_TYPE_EXCLUSIONS).some((list) => list.includes(permission));
  return gated && !isKnownPartyType(principal);
}

function isExcludedForPartyType(principal: Principal, permission: Permission): boolean {
  const id = principal.partyTypeId;
  if (id === undefined || !Object.hasOwn(PARTY_TYPE_EXCLUSIONS, id)) return false;
  return PARTY_TYPE_EXCLUSIONS[id]?.includes(permission) ?? false;
}

/** A party type only narrows its class ceiling. Unknown ids and class mismatches fail closed. */
function exceedsPartyTypeNarrowing(principal: Principal, permission: Permission): boolean {
  if (principal.partyTypeId === undefined) return false;
  if (!Object.hasOwn(PARTY_TYPE_NARROWING, principal.partyTypeId)) {
    return !(isKnownPartyType(principal) && UNNARROWED_PARTY_TYPES.has(principal.partyTypeId));
  }
  const narrowing = PARTY_TYPE_NARROWING[principal.partyTypeId];
  return narrowing?.class !== principal.partyType || !narrowing.permissions.includes(permission);
}

/**
 * Spec 01 3.3 scope marks. A (T) permission needs a tenant-scope assignment.
 * Group scope (G) is not modelled yet, so a (G) permission always denies: fail closed.
 * An operator-plane permission (O) is never granted on the tenant plane, whatever a custom
 * role holds: the operator plane has its own authorisation (ADR-0019).
 */
export function scopeMarkFailure(
  assignment: RoleAssignment,
  permission: Permission,
): Failure | null {
  const mark = PERMISSION_SCOPES[permission];
  if (mark === 'group') return ReasonCode.GroupScopeUnsupported;
  if (mark === 'operator_plane') return ReasonCode.OperatorPlaneOnly;
  if (mark === 'tenant' && assignment.scope.level !== 'tenant')
    return ReasonCode.TenantScopeRequired;
  return null;
}

/** Only the party `any` is unrestricted. Every other party must match the principal. */
export function partyOk(role: RoleDefinition, principal: Principal): boolean {
  return role.parties.some(
    (party) =>
      party === 'any' ||
      party === principal.partyType ||
      (party === 'host_tenant' && principal.hostTenant === true) ||
      (party === 'platform_staff' && principal.platformStaff === true),
  );
}

export function orgOk(
  principal: Principal,
  resource: ResourceContext,
  provisionalParty: boolean,
): boolean {
  const { orgId } = principal;
  if (resource.ownerOrgId === orgId || resource.assignedOrgId === orgId) return true;
  return provisionalParty && (resource.sharedWithOrgIds?.includes(orgId) ?? false);
}

export function locationOk(prefixes: readonly string[], path: string | undefined): boolean {
  return prefixes.some((prefix) => isWithinPrefix(prefix, path));
}

/** Read-like actions never need record ownership: view, read, query and view_* . */
export const isReadLike = (action: string): boolean =>
  READ_ACTIONS.has(action) || action.startsWith('view_');

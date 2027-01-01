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
import type { DimensionlessType } from './dimensionless.js';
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

/**
 * Resources without a `view` of their own, seen by whoever sees what they hang on. `listedAs` is the
 * list that shows the thing hung on, when that list belongs to no trade and no area: a person is
 * then not told that a record on a drawing they can open does not exist.
 */
const SEEN_THROUGH: ReadonlyMap<string, { view: Permission; listedAs?: DimensionlessType }> =
  new Map([['drawing_note', { view: 'drawing:view', listedAs: 'drawing_register' }]]);

/** The permission that lets a principal see a record of the same resource, if the catalogue has one. */
export function visibilityPermission(permission: Permission): Permission | undefined {
  const { resource } = split(permission);
  const seenThrough = SEEN_THROUGH.get(resource);
  if (seenThrough !== undefined) return seenThrough.view;
  return ['view', 'read']
    .map((action) => `${resource}:${action}`)
    .find((candidate): candidate is Permission => KNOWN.has(candidate));
}

/** The resource as the question "may this person see it" is put for `permission`. */
export function asSeen(permission: Permission, resource: ResourceContext): ResourceContext {
  const listedAs = SEEN_THROUGH.get(split(permission).resource)?.listedAs;
  if (listedAs === undefined) return resource;
  const { discipline: _discipline, locationPath: _locationPath, ...rest } = resource;
  return { ...rest, dimensions: 'none', resourceType: listedAs };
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

/** Ceilings cover only resources with a 3.4.1 row, and never the built-in host-tenant roles. */
function isUnderCeiling(
  principal: Principal,
  role: RoleDefinition,
  permission: Permission,
): boolean {
  if (principal.hostTenant === true && isBuiltInHostRole(role)) return false;
  return PARTY_CEILING_RESOURCES.includes(split(permission).resource);
}

// Classes are data, never listed here.
const ceilingOf = (partyType: string): readonly string[] | undefined => {
  const ceilings: Readonly<Record<string, readonly string[]>> = PARTY_CEILINGS;
  return Object.hasOwn(ceilings, partyType) ? ceilings[partyType] : undefined;
};

/**
 * Spec 01 3.4.1: a party can never receive an action outside its template, whatever a
 * role grants. A principal whose class has no ceiling (`third_party`, `other`) is refused.
 */
export function exceedsPartyCeiling(
  principal: Principal,
  role: RoleDefinition,
  permission: Permission,
): boolean {
  if (!isUnderCeiling(principal, role, permission)) return false;
  if (!(ceilingOf(principal.partyType)?.includes(permission) ?? false)) return true;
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
 * A permission under a ceiling, or one that some party type never holds, needs a known party type
 * of the principal's class: a missing field must never read as "not narrowed" (RULINGS 15).
 */
export function lacksRequiredPartyType(
  principal: Principal,
  role: RoleDefinition,
  permission: Permission,
): boolean {
  const excluded = Object.values(PARTY_TYPE_EXCLUSIONS).some((list) => list.includes(permission));
  // A class without a ceiling is refused by the ceiling itself, under its own reason.
  const narrowable =
    ceilingOf(principal.partyType) !== undefined && isUnderCeiling(principal, role, permission);
  return (excluded || narrowable) && !isKnownPartyType(principal);
}

function isExcludedForPartyType(principal: Principal, permission: Permission): boolean {
  const id = principal.partyTypeId;
  if (id === undefined || !Object.hasOwn(PARTY_TYPE_EXCLUSIONS, id)) return false;
  return PARTY_TYPE_EXCLUSIONS[id]?.includes(permission) ?? false;
}

/** A party type only narrows its class ceiling. Unknown ids and class mismatches fail closed. */
function exceedsPartyTypeNarrowing(principal: Principal, permission: Permission): boolean {
  if (principal.partyTypeId === undefined) return true;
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
/** Fails closed: an action added later is a write until it is named here. */
export const isAllowedWhileSuspended = (action: string): boolean =>
  isReadLike(action) || action === 'download' || action === 'export';

export const isReadLike = (action: string): boolean =>
  READ_ACTIONS.has(action) || action.startsWith('view_');

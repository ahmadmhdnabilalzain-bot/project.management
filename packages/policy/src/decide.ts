import {
  PARTY_CEILING_RESOURCES,
  PARTY_CEILINGS,
  PERMISSION_SCOPES,
  PERMISSIONS,
  SEPARATION_OF_DUTIES_PERMISSIONS,
  type Permission,
} from './generated/catalogue.js';
import { PARTY_TYPE_NARROWING } from './party-narrowing.js';
import { ROLE_GRANTS } from './generated/role-grants.js';
import {
  type DecideInput,
  type Decision,
  type Principal,
  ReasonCode,
  type Sensitivity,
  type ResourceContext,
  type RoleAssignment,
} from './model.js';
import { isWithinPrefix } from './location.js';
import type { RoleDefinition } from './types.js';

const KNOWN = new Set<string>(PERMISSIONS);
const READ_ACTIONS = new Set(['view', 'read', 'query']);
/** Actions that decide a step in an approval workflow (A6). */
const DECISION_ACTIONS = new Set([
  'review',
  'approve',
  'reject',
  'certify',
  'inspect',
  'verify',
  'instruct',
  'authorise',
  'acknowledge',
]);
const SOD = new Set<string>(SEPARATION_OF_DUTIES_PERMISSIONS);
const EDIT_ACTIONS = new Set(['edit', 'delete']);

/** Order matters: a later failure means the assignment got further, so it is the better explanation. */
const STAGES = [
  ReasonCode.NoGrant,
  ReasonCode.PartyCeiling,
  ReasonCode.TenantScopeRequired,
  ReasonCode.GroupScopeUnsupported,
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
type Failure = (typeof STAGES)[number];
const stageOf = (f: Failure): number => STAGES.indexOf(f);

function split(permission: string): { resource: string; action: string } {
  const index = permission.indexOf(':');
  return { resource: permission.slice(0, index), action: permission.slice(index + 1) };
}

/** A role id that is not in the generated table (corrupt data) grants nothing. */
function roleOf(assignment: RoleAssignment): RoleDefinition | undefined {
  return Object.hasOwn(ROLE_GRANTS, assignment.roleId) ? ROLE_GRANTS[assignment.roleId] : undefined;
}

function grants(assignment: RoleAssignment, permission: string): boolean {
  return (
    (roleOf(assignment)?.permissions as readonly string[] | undefined)?.includes(permission) ??
    false
  );
}

/** The permission that lets a principal see a record of the same resource, if the catalogue has one. */
function visibilityPermission(permission: Permission): Permission | undefined {
  const { resource } = split(permission);
  return ['view', 'read']
    .map((action) => `${resource}:${action}`)
    .find((candidate): candidate is Permission => KNOWN.has(candidate));
}

function scopeApplies(assignment: RoleAssignment, resource: ResourceContext): boolean {
  if (assignment.scope.level === 'tenant') return true;
  return resource.projectId !== undefined && resource.projectId === assignment.scope.projectId;
}

/**
 * Spec 01 3.4.1: a party can never receive an action outside its template, whatever a
 * role grants. Applies to the four party types and only to resources with a 3.4.1 row.
 */
function exceedsPartyCeiling(
  principal: Principal,
  role: RoleDefinition,
  permission: Permission,
): boolean {
  // Host-tenant roles are not party roles: no ceiling applies to them (spec 01 3.4.1).
  if (principal.hostTenant === true && role.parties.every((party) => party === 'host_tenant')) {
    return false;
  }
  if (!PARTY_CEILING_RESOURCES.includes(split(permission).resource)) return false;
  // The ceiling is that of the principal's party class. Classes are data, never listed here.
  const ceilings: Readonly<Record<string, readonly string[]>> = PARTY_CEILINGS;
  if (!Object.hasOwn(ceilings, principal.partyType)) return false;
  if (!(ceilings[principal.partyType]?.includes(permission) ?? false)) return true;
  return exceedsPartyTypeNarrowing(principal, permission);
}

/** A party type only narrows its class ceiling. Unknown ids and class mismatches fail closed. */
function exceedsPartyTypeNarrowing(principal: Principal, permission: Permission): boolean {
  if (principal.partyTypeId === undefined) return false;
  if (!Object.hasOwn(PARTY_TYPE_NARROWING, principal.partyTypeId)) return true;
  const narrowing = PARTY_TYPE_NARROWING[principal.partyTypeId];
  return narrowing?.class !== principal.partyType || !narrowing.permissions.includes(permission);
}

/**
 * Spec 01 3.3 scope marks. A (T) permission needs a tenant-scope assignment.
 * Group scope (G) is not modelled yet, so a (G) permission always denies: fail closed.
 */
function scopeMarkFailure(assignment: RoleAssignment, permission: Permission): Failure | null {
  const mark = PERMISSION_SCOPES[permission];
  if (mark === 'group') return ReasonCode.GroupScopeUnsupported;
  if (mark === 'tenant' && assignment.scope.level !== 'tenant')
    return ReasonCode.TenantScopeRequired;
  return null;
}

/** Only the party `any` is unrestricted. Every other party must match the principal. */
function partyOk(role: RoleDefinition, principal: Principal): boolean {
  return role.parties.some(
    (party) =>
      party === 'any' ||
      party === principal.partyType ||
      (party === 'host_tenant' && principal.hostTenant === true) ||
      (party === 'platform_staff' && principal.platformStaff === true),
  );
}

function orgOk(
  principal: Principal,
  resource: ResourceContext,
  provisionalParty: boolean,
): boolean {
  const { orgId } = principal;
  if (resource.ownerOrgId === orgId || resource.assignedOrgId === orgId) return true;
  return provisionalParty && (resource.sharedWithOrgIds?.includes(orgId) ?? false);
}

function locationOk(prefixes: readonly string[], path: string | undefined): boolean {
  return prefixes.some((prefix) => isWithinPrefix(prefix, path));
}

/** Read-like actions never need record ownership: view, read, query and view_* . */
const isReadLike = (action: string): boolean =>
  READ_ACTIONS.has(action) || action.startsWith('view_');

/**
 * The conditions that decide whether an assignment applies to this record at
 * all: scope, party role, organisation (A2), discipline (A3), location (A4) and
 * confidentiality (A8). Shared by every caller, so clearances and workflow
 * assignees are judged exactly like any other action.
 */
function applicabilityFailure(
  principal: Principal,
  assignment: RoleAssignment,
  role: RoleDefinition,
  resource: ResourceContext,
  provisionalParty: boolean,
): Failure | null {
  if (!scopeApplies(assignment, resource)) return ReasonCode.OutOfScope;
  if (!partyOk(role, principal)) return ReasonCode.PartyRoleMismatch;
  if (role.abac.includes('A2') && !orgOk(principal, resource, provisionalParty)) {
    return ReasonCode.OrgMismatch;
  }
  // A3 and A4 fail closed: a role that carries the condition needs a non-empty list.
  // Roles without the condition keep the list as an optional narrowing.
  const disciplines = assignment.disciplines ?? [];
  if (disciplines.length > 0 || role.abac.includes('A3')) {
    if (resource.discipline === undefined || !disciplines.includes(resource.discipline)) {
      return ReasonCode.DisciplineMismatch;
    }
  }
  const prefixes = assignment.locationPrefixes ?? [];
  if (prefixes.length > 0 || role.abac.includes('A4')) {
    if (!locationOk(prefixes, resource.locationPath)) return ReasonCode.LocationOutOfScope;
  }
  if (
    resource.confidential === true &&
    !(resource.accessList?.includes(principal.userId) ?? false)
  ) {
    return ReasonCode.ConfidentialNotListed;
  }
  return null;
}

/** True when the principal holds the role in an assignment that applies to this record. */
function holdsRoleHere(
  principal: Principal,
  roleId: string,
  resource: ResourceContext,
  provisionalParty: boolean,
): boolean {
  return principal.assignments.some((a) => {
    const role = roleOf(a);
    return (
      role !== undefined &&
      a.roleId === roleId &&
      applicabilityFailure(principal, a, role, resource, provisionalParty) === null
    );
  });
}

/**
 * Checks one assignment against one permission. Returns null when it allows,
 * otherwise the first failing stage. `visibilityOnly` skips the conditions that
 * only restrict acting on a record you can already see (A5, A6, workflow lock).
 */
function evaluate(
  principal: Principal,
  assignment: RoleAssignment,
  permission: Permission,
  resource: ResourceContext,
  provisionalParty: boolean,
  visibilityOnly: boolean,
): Failure | null {
  const role = roleOf(assignment);
  if (role === undefined || !grants(assignment, permission)) return ReasonCode.NoGrant;
  if (exceedsPartyCeiling(principal, role, permission)) return ReasonCode.PartyCeiling;
  const markFailure = scopeMarkFailure(assignment, permission);
  if (markFailure !== null) return markFailure;
  const inapplicable = applicabilityFailure(
    principal,
    assignment,
    role,
    resource,
    provisionalParty,
  );
  if (inapplicable !== null) return inapplicable;
  const conditions = role.conditions[permission] ?? [];
  // A9 "own crew": crews do not exist before R2, so it fails closed (spec 01 3.2).
  if (conditions.includes('A9')) return ReasonCode.CrewUnavailable;
  if (visibilityOnly) return null;
  const { action } = split(permission);
  const ownRecordsOnly =
    assignment.ownRecordsOnly ?? (role.abac.includes('A5') || conditions.includes('A5'));
  if (ownRecordsOnly && !isReadLike(action) && resource.createdBy !== principal.userId) {
    return ReasonCode.NotOwner;
  }
  if (conditions.includes('PRESENTER') && resource.presenterId !== principal.userId) {
    return ReasonCode.NotPresenter;
  }
  // R-54: the maker never checks. Unknown makers fail closed.
  if (
    SOD.has(permission) &&
    (resource.makerUserIds === undefined || resource.makerUserIds.includes(principal.userId))
  ) {
    return ReasonCode.SeparationOfDuties;
  }
  const step = resource.workflow?.openStep;
  if (DECISION_ACTIONS.has(action) && step !== undefined) {
    const assigned =
      step.assigneeUserIds.includes(principal.userId) ||
      step.assigneeRoleIds.some((id) => holdsRoleHere(principal, id, resource, provisionalParty));
    if (!assigned) return ReasonCode.WorkflowNotAssigned;
  }
  if (EDIT_ACTIONS.has(action) && resource.workflow?.lockedForEdit === true) {
    return ReasonCode.WorkflowLocked;
  }
  return null;
}

function explicitlyDenied(
  principal: Principal,
  permission: string,
  resource: ResourceContext,
): boolean {
  return principal.assignments.some(
    (a) =>
      scopeApplies(a, resource) &&
      ((a.deny as readonly string[] | undefined)?.includes(permission) ?? false),
  );
}

/**
 * Whether the principal passes the full decision path for a clearance
 * permission on this record: grant, scope, party, ABAC and explicit denies.
 */
function holdsClearance(
  principal: Principal,
  permission: Permission,
  resource: ResourceContext,
  provisionalParty: boolean,
): boolean {
  return (
    !explicitlyDenied(principal, permission, resource) &&
    principal.assignments.some(
      (a) => evaluate(principal, a, permission, resource, provisionalParty, false) === null,
    )
  );
}

function canSee(
  principal: Principal,
  permission: Permission,
  resource: ResourceContext,
  provisionalParty: boolean,
): boolean {
  const viewPermission = visibilityPermission(permission);
  if (viewPermission === undefined) return true;
  if (explicitlyDenied(principal, viewPermission, resource)) return false;
  return principal.assignments.some(
    (a) => evaluate(principal, a, viewPermission, resource, provisionalParty, true) === null,
  );
}

function maskFields(
  principal: Principal,
  resource: ResourceContext,
  allowed: boolean,
  provisionalParty: boolean,
): readonly string[] {
  const fields = resource.fields;
  if (fields === undefined) return [];
  const entries = Object.entries(fields);
  if (!allowed) return entries.map(([name]) => name).sort();
  const hasS2 = principal.clearances?.includes('S2') ?? false;
  const ownOrg = resource.ownerOrgId !== undefined && resource.ownerOrgId === principal.orgId;
  const hasS3 =
    holdsClearance(principal, 'worker:view_identity', resource, provisionalParty) ||
    holdsClearance(principal, 'incident:view', resource, provisionalParty);
  const hasS4 = holdsClearance(principal, 'worker:view_wage', resource, provisionalParty);
  const stillMasked: Readonly<Record<Sensitivity, boolean>> = {
    S0: false,
    S1: !ownOrg,
    S2: !hasS2,
    S3: !hasS3,
    S4: !hasS4,
  };
  return (
    entries
      // An unknown class (not in the table) is masked.
      .filter(
        ([, sensitivity]) => (stillMasked as Partial<Record<string, boolean>>)[sensitivity] ?? true,
      )
      .map(([name]) => name)
      .sort()
  );
}

/**
 * Decides whether the principal may perform the permission on the resource.
 * Pure and deterministic. Order: unknown permission, tenant, explicit deny,
 * RBAC grant, then ABAC. Deny by default.
 */
export function decide(input: DecideInput): Decision {
  const { principal, permission, resource } = input;
  const provisionalParty = input.options?.provisionalPartyScope === true;
  const allFields = maskFields(principal, resource, false, provisionalParty);
  const deny = (reason: Decision['reason'], visibility: Decision['visibility']): Decision => ({
    effect: 'deny',
    visibility,
    reason,
    maskedFields: allFields,
  });

  if (!KNOWN.has(permission)) return deny(ReasonCode.UnknownPermission, 'visible');
  if (principal.tenantId !== resource.tenantId) return deny(ReasonCode.TenantMismatch, 'hidden');

  const isRead = READ_ACTIONS.has(split(permission).action);
  const denied = (reason: Decision['reason']): Decision =>
    deny(
      reason,
      !isRead && canSee(principal, permission, resource, provisionalParty) ? 'visible' : 'hidden',
    );

  if (explicitlyDenied(principal, permission, resource)) return denied(ReasonCode.ExplicitDeny);

  const failures = principal.assignments.map((assignment) =>
    evaluate(principal, assignment, permission, resource, provisionalParty, false),
  );
  if (failures.includes(null)) {
    return {
      effect: 'allow',
      visibility: 'visible',
      reason: ReasonCode.Allowed,
      maskedFields: maskFields(principal, resource, true, provisionalParty),
    };
  }
  const best = failures.reduce<Failure>(
    (acc, failure) => (failure !== null && stageOf(failure) > stageOf(acc) ? failure : acc),
    ReasonCode.NoGrant,
  );
  return denied(best);
}

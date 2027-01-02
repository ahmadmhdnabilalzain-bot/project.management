import { NOTHING_WAIVED, waivedDimensions, type WaivedDimensions } from './dimensionless.js';
import { disciplineKey } from './discipline.js';
import { SEPARATION_OF_DUTIES_PERMISSIONS, type Permission } from './generated/catalogue.js';
import {
  type DecideInput,
  type Decision,
  type Principal,
  ReasonCode,
  type Sensitivity,
  type ResourceContext,
  type RoleAssignment,
} from './model.js';
import {
  type Failure,
  KNOWN,
  READ_ACTIONS,
  exceedsPartyCeiling,
  lacksRequiredPartyType,
  grants,
  isReadLike,
  locationOk,
  orgOk,
  partyOk,
  roleOf,
  scopeApplies,
  scopeMarkFailure,
  split,
  stageOf,
  visibilityPermission,
  asSeen,
  isAllowedWhileSuspended,
} from './decision-rules.js';
import type { RoleDefinition } from './types.js';

/** Actions that decide a step in an approval workflow (A6). */
const DECISION_ACTIONS = new Set([
  'review',
  'check',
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

/**
 * Resources only their owning organisation may touch, whatever a role says. A tax invoice shows the
 * claim amount and is addressed to the client, so being its assignee must not open it (RULINGS 14).
 */
const OWNER_ONLY_RESOURCES: ReadonlySet<string> = new Set(['taxinvoice']);

const holdsDiscipline = (limits: readonly string[], discipline: string): boolean => {
  const wanted = disciplineKey(discipline);
  return limits.some((limit) => disciplineKey(limit) === wanted);
};

/**
 * The conditions that decide whether an assignment applies to this record at
 * all: scope, party role, organisation (A2), discipline (A3), location (A4) and
 * confidentiality (A8). Shared by every caller, so clearances and workflow
 * assignees are judged exactly like any other action. `waived` is set only for a
 * declared record type without one or both dimensions, and touches A3 and A4 alone.
 */
function applicabilityFailure(
  principal: Principal,
  assignment: RoleAssignment,
  role: RoleDefinition,
  resource: ResourceContext,
  provisionalParty: boolean,
  waived: WaivedDimensions,
): Failure | null {
  if (!scopeApplies(assignment, resource)) return ReasonCode.OutOfScope;
  if (!partyOk(role, principal)) return ReasonCode.PartyRoleMismatch;
  if (role.abac.includes('A2') && !orgOk(principal, resource, provisionalParty)) {
    return ReasonCode.OrgMismatch;
  }
  // A3 and A4 fail closed: a role that carries the condition needs a non-empty list.
  // Roles without the condition keep the list as an optional narrowing.
  const disciplines = assignment.disciplines ?? [];
  if (
    disciplines !== 'all' &&
    !waived.discipline &&
    (disciplines.length > 0 || role.abac.includes('A3'))
  ) {
    if (resource.discipline === undefined || !holdsDiscipline(disciplines, resource.discipline)) {
      return ReasonCode.DisciplineMismatch;
    }
  }
  const prefixes = assignment.locationPrefixes ?? [];
  if (prefixes !== 'all' && !waived.location && (prefixes.length > 0 || role.abac.includes('A4'))) {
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
      applicabilityFailure(principal, a, role, resource, provisionalParty, NOTHING_WAIVED) === null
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
  if (lacksRequiredPartyType(principal, role, permission)) return ReasonCode.PartyTypeRequired;
  if (exceedsPartyCeiling(principal, role, permission)) return ReasonCode.PartyCeiling;
  const markFailure = scopeMarkFailure(assignment, permission);
  if (markFailure !== null) return markFailure;
  const inapplicable = applicabilityFailure(
    principal,
    assignment,
    role,
    resource,
    provisionalParty,
    waivedDimensions(resource, permission),
  );
  if (inapplicable !== null) return inapplicable;
  if (OWNER_ONLY_RESOURCES.has(split(permission).resource)) {
    if (resource.ownerOrgId !== principal.orgId) return ReasonCode.OrgMismatch;
  }
  const conditions = role.conditions[permission] ?? [];
  // A9 "own crew": crews do not exist before R2, so it fails closed (spec 01 3.2).
  if (conditions.includes('A9')) return ReasonCode.CrewUnavailable;
  // Per-string A2 limits one permission of a role that otherwise reaches other organisations.
  // An unknown party type is not the main contractor, so it is limited too.
  const ownOnly =
    conditions.includes('A2') ||
    (conditions.includes('A2_OUTSIDE_MAIN') && principal.partyTypeId !== 'main_contractor');
  if (ownOnly && !orgOk(principal, resource, provisionalParty)) {
    return ReasonCode.OrgMismatch;
  }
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
  const seen = asSeen(permission, resource);
  if (explicitlyDenied(principal, viewPermission, seen)) return false;
  return principal.assignments.some(
    (a) => evaluate(principal, a, viewPermission, seen, provisionalParty, true) === null,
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

  if (principal.suspended === true && !isAllowedWhileSuspended(split(permission).action)) {
    return denied(ReasonCode.PartySuspended);
  }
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

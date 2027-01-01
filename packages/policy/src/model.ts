import type { DimensionlessType } from './dimensionless.js';
import type { PartyClassId, Permission } from './generated/catalogue.js';
import type { RoleId } from './generated/role-grants.js';

/** Closed set of reasons a decision can carry. Never add free text. */
export const ReasonCode = {
  Allowed: 'ALLOWED',
  UnknownPermission: 'UNKNOWN_PERMISSION',
  TenantMismatch: 'TENANT_MISMATCH',
  ExplicitDeny: 'EXPLICIT_DENY',
  NoGrant: 'NO_GRANT',
  OutOfScope: 'OUT_OF_SCOPE',
  PartyRoleMismatch: 'PARTY_ROLE_MISMATCH',
  PartyCeiling: 'PARTY_CEILING',
  PartyTypeRequired: 'PARTY_TYPE_REQUIRED',
  TenantScopeRequired: 'TENANT_SCOPE_REQUIRED',
  GroupScopeUnsupported: 'GROUP_SCOPE_UNSUPPORTED',
  OperatorPlaneOnly: 'OPERATOR_PLANE_ONLY',
  OrgMismatch: 'ORG_MISMATCH',
  DisciplineMismatch: 'DISCIPLINE_MISMATCH',
  LocationOutOfScope: 'LOCATION_OUT_OF_SCOPE',
  ConfidentialNotListed: 'CONFIDENTIAL_NOT_LISTED',
  NotOwner: 'NOT_OWNER',
  WorkflowNotAssigned: 'WORKFLOW_NOT_ASSIGNED',
  WorkflowLocked: 'WORKFLOW_LOCKED',
  CrewUnavailable: 'CREW_UNAVAILABLE',
  NotPresenter: 'NOT_PRESENTER',
  SeparationOfDuties: 'SEPARATION_OF_DUTIES',
  PartySuspended: 'PARTY_SUSPENDED',
} as const;
export type ReasonCode = (typeof ReasonCode)[keyof typeof ReasonCode];

/** Spec 01 section 3.5. */
export type Sensitivity = 'S0' | 'S1' | 'S2' | 'S3' | 'S4';

/**
 * Party class of the principal's organisation. Classes are generated from spec 01 3.4.1,
 * never listed here. There is no labourer class: labourers are records (R-20).
 */
export type PartyType = PartyClassId | 'third_party' | 'other';

export type AssignmentScope =
  { readonly level: 'tenant' } | { readonly level: 'project'; readonly projectId: string };

/** A role bound to a user in a scope, with optional ABAC conditions (spec 01 section 3.1). */
export interface RoleAssignment {
  readonly roleId: RoleId;
  readonly scope: AssignmentScope;
  /**
   * A3: only resources whose `discipline` is listed, or `'all'` for no restriction. Absent = no
   * restriction, except for a role that carries A3, which is then refused.
   */
  readonly disciplines?: 'all' | readonly string[];
  /**
   * A4: only resources whose `locationPath` is at or under one of these paths,
   * e.g. `/site/b1/l3`. Each must be a valid non-root path (see `validateAssignment`);
   * an invalid prefix matches nothing. `'all'` lifts the condition, also for a record that has
   * no location; a role that carries A4 is refused without a value.
   */
  readonly locationPrefixes?: 'all' | readonly string[];
  /**
   * A5: non-read actions only on records the principal created. Left unset, the
   * role template decides (on when its ABAC column lists A5). Set `false` to
   * override the template, `true` to force it.
   */
  readonly ownRecordsOnly?: boolean;
  /** Explicit denies. They beat every allow, from any assignment whose scope applies. */
  readonly deny?: readonly Permission[];
}

export interface Principal {
  readonly userId: string;
  readonly tenantId: string;
  /** The caller's participation is suspended: it may read what its roles allow and change nothing. */
  readonly suspended?: boolean;
  readonly orgId: string;
  readonly partyType: PartyType;
  /**
   * Optional party type inside the class (L-038). It may only narrow the class
   * ceiling (see `PARTY_TYPE_NARROWING`). An id the table does not know fails closed.
   */
  readonly partyTypeId?: string;
  /** The principal's organisation is the host tenant. Matches roles whose party is Host tenant. */
  readonly hostTenant?: boolean;
  /** The principal is platform staff. Matches roles whose party is Platform staff. */
  readonly platformStaff?: boolean;
  readonly assignments: readonly RoleAssignment[];
  /** Commercial clearance for S2 fields. S3 and S4 are decided by grants (spec 01 section 3.5). */
  readonly clearances?: readonly 'S2'[];
}

export interface WorkflowContext {
  /** The module's state machine says edits and deletes are no longer allowed. */
  readonly lockedForEdit?: boolean;
  /** Present when an approval step is open on the record. */
  readonly openStep?: {
    readonly assigneeUserIds: readonly string[];
    readonly assigneeRoleIds: readonly RoleId[];
  };
}

export interface ResourceContext {
  readonly tenantId: string;
  readonly projectId?: string;
  readonly id?: string;
  readonly ownerOrgId?: string;
  readonly assignedOrgId?: string;
  /** PROVISIONAL (D-05): only read when `options.provisionalPartyScope` is true. */
  readonly sharedWithOrgIds?: readonly string[];
  readonly discipline?: string;
  readonly locationPath?: string;
  /**
   * `'none'`: set by the resolver of a record type that has no discipline or location by nature.
   * `'no_discipline'`: the record keeps its location and has no discipline.
   * Honoured only for a `resourceType` on the list `TYPES_WITHOUT_DIMENSIONS`. Never derived from
   * the two being empty.
   */
  readonly dimensions?: 'none' | 'no_discipline';
  readonly resourceType?: DimensionlessType;
  readonly createdBy?: string;
  /** Toolbox-talk presenter. Needed by permissions carrying the PRESENTER condition. */
  readonly presenterId?: string;
  /**
   * Users who made or prepared the record (R-54 separation of duties). Required for
   * the maker-checker permissions: left unset, those permissions deny (fail closed).
   */
  readonly makerUserIds?: readonly string[];
  /** A8: when true, only principals in `accessList` see the record. */
  readonly confidential?: boolean;
  readonly accessList?: readonly string[];
  readonly workflow?: WorkflowContext;
  /** Field name -> sensitivity class. Drives `maskedFields`. Field values are never passed in. */
  readonly fields?: Readonly<Record<string, Sensitivity>>;
}

export interface DecideOptions {
  /**
   * PROVISIONAL (threat model D-05, pending the ADR-0005 amendment): treat
   * `resource.sharedWithOrgIds` containing `principal.orgId` as satisfying the
   * organisation condition (A2). Off by default; remove or replace when the
   * amendment defines party scope.
   */
  readonly provisionalPartyScope?: boolean;
}

export interface DecideInput {
  readonly principal: Principal;
  /** Typed as `Permission` for callers. Unknown strings still deny at run time. */
  readonly permission: Permission;
  readonly resource: ResourceContext;
  readonly options?: DecideOptions;
}

export interface Decision {
  readonly effect: 'allow' | 'deny';
  /** `hidden` maps to HTTP 404 (D-04), `visible` plus deny to 403. */
  readonly visibility: 'visible' | 'hidden';
  readonly reason: ReasonCode;
  readonly maskedFields: readonly string[];
}

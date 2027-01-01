/**
 * Who sees an inspection request and its booking (design 04 §2.2, "Visibility of inspections and
 * bookings", B-1; leader decision awaiting the owner's confirmation). The inspection tables are
 * class WSH, so the database shows every row to the whole project and this module narrows it.
 * `visibleInspections` is the one predicate every list, detail, search and export path uses, and
 * a caller outside it gets `404 NOT_FOUND`, never `403`.
 *
 * - **The requester** (`owner_org_id`) sees the whole record. Nobody else sees a draft, a new
 *   attempt that is a draft again included, or a request that was never sent (RULINGS §32).
 * - **The inspecting organisation** (`counterpart_org_id`) and the subcontractor of the
 *   request's package see the whole record of a sent request.
 * - **The other main consultants** read a sent request, bookings included, and change nothing.
 * - **The client side** (project director, developer representative) sees the status and the
 *   result of a sent request, because site status stays visible up the chain (ADR-0005
 *   Amendment 4a), but not the booking detail (proposed and counter-proposed slots).
 * - **Everyone else** sees nothing, a manager of an uninvolved organisation included.
 *
 * **This is a narrowing filter, never a grant.** Involvement is resolved at organisation level,
 * and it is always ANDed with the caller's `canView` decision and the `withScope` location and
 * trade scope (A3, A4). An organisation being involved, or a project-level appointment, never
 * widens what a viewer may see past their own scope: a user of an involved organisation who is
 * outside the zone scope sees nothing. Use `inspectionVisibilityWithin`, which applies the AND;
 * `inspectionVisibility` alone answers only the organisation question.
 *
 * The policy service resolves who the caller is. This module never reads a party type or a role.
 */
export interface InspectionCaller {
  /** The organisation the caller acts for (`app.party_org_id`). */
  readonly organisationId: string;
  /** True for the client side: the project director and the developer representative. */
  readonly clientSide: boolean;
  /** The lead or supervision consultant, whether or not it inspects (RULINGS §32). */
  readonly mainConsultant?: boolean;
}

/** The organisations a request involves. `packageOrgId` is null when the request has no subcontractor package. */
export interface InspectionInvolvement {
  readonly ownerOrgId: string;
  readonly counterpartOrgId: string | null;
  readonly packageOrgId: string | null;
  /** A draft, or never sent: it stays with the companies involved (RULINGS §32). */
  readonly unsent?: boolean;
  /** Sent before and a draft again: the client keeps reading what was last sent. */
  readonly redraft?: boolean;
}

export type InspectionVisibility = 'full' | 'read_only' | 'status_and_result' | 'hidden';

/**
 * The filter a repository turns into SQL. A row is visible when the caller's organisation raised
 * it (`involvedOrgId`); once it is sent, also when that organisation inspects it, or, with
 * `seesEveryRowStatus`, always.
 */
export interface InspectionFilter {
  readonly involvedOrgId: string;
  readonly seesEveryRowStatus: boolean;
}

/**
 * The narrowing filter for a repository query. It is ANDed with the policy service's `canView`
 * and with `withScope`; on its own it grants nothing.
 */
export function visibleInspections(caller: InspectionCaller): InspectionFilter {
  return {
    involvedOrgId: caller.organisationId,
    seesEveryRowStatus: caller.clientSide || caller.mainConsultant === true,
  };
}

/** What the caller may see of one request: all of it, its status and result, or nothing. */
export function inspectionVisibility(
  caller: InspectionCaller,
  row: InspectionInvolvement,
): InspectionVisibility {
  if (row.ownerOrgId === caller.organisationId) return 'full';
  if (row.unsent === true) return 'hidden';
  if (row.redraft === true) return caller.clientSide ? 'status_and_result' : 'hidden';
  if ([row.counterpartOrgId, row.packageOrgId].includes(caller.organisationId)) return 'full';
  if (caller.mainConsultant === true) return 'read_only';
  return caller.clientSide ? 'status_and_result' : 'hidden';
}

/**
 * The policy service's answers for one request, which the organisation filter narrows further:
 * whether the caller holds the view permission for it (`canView`) and whether the request is
 * inside the caller's `withScope` location and trade scope (`inScope`).
 */
export interface InspectionScope {
  readonly canView: boolean;
  readonly inScope: boolean;
}

/**
 * What the caller may see of one request: the organisation filter ANDed with `canView` and the
 * scope. Either one failing hides the request, whatever the organisations say.
 */
export function inspectionVisibilityWithin(
  scope: InspectionScope,
  caller: InspectionCaller,
  row: InspectionInvolvement,
): InspectionVisibility {
  if (!scope.canView || !scope.inScope) return 'hidden';
  return inspectionVisibility(caller, row);
}

/** Whether the caller may see a request at all (never true unless `canView` and the scope allow it). */
export function canSeeInspection(
  scope: InspectionScope,
  caller: InspectionCaller,
  row: InspectionInvolvement,
): boolean {
  return inspectionVisibilityWithin(scope, caller, row) !== 'hidden';
}

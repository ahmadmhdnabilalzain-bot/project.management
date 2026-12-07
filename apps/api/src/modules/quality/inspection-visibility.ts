/**
 * Who sees an inspection request and its booking (design 04 §2.2, "Visibility of inspections and
 * bookings", B-1; leader decision awaiting the owner's confirmation). The inspection tables are
 * class WSH, so the database shows every row to the whole project and this module narrows it.
 * `visibleInspections` is the one predicate every list, detail, search and export path uses, and
 * a caller outside it gets `404 NOT_FOUND`, never `403`.
 *
 * - **Involved organisations** see the whole record, bookings included: the requester
 *   (`owner_org_id`), the inspecting organisation (`counterpart_org_id`) and the subcontractor of
 *   the request's package. Their users, managers included, are users of those organisations.
 * - **The client side** (project director, developer representative) sees the status and the
 *   result of every WIR and MIR, because site status stays visible up the chain (ADR-0005
 *   Amendment 4a), but not the booking detail (proposed and counter-proposed slots).
 * - **Everyone else** sees nothing, a manager of an uninvolved organisation included.
 *
 * The policy service resolves who the caller is. This module never reads a party type or a role.
 */
export interface InspectionCaller {
  /** The organisation the caller acts for (`app.party_org_id`). */
  readonly organisationId: string;
  /** True for the client side: the project director and the developer representative. */
  readonly clientSide: boolean;
}

/** The organisations a request involves. `packageOrgId` is null when the request has no subcontractor package. */
export interface InspectionInvolvement {
  readonly ownerOrgId: string;
  readonly counterpartOrgId: string | null;
  readonly packageOrgId: string | null;
}

export type InspectionVisibility = 'full' | 'status_and_result' | 'hidden';

/**
 * The filter a repository turns into SQL: a row is visible when one of its three organisation
 * columns equals `involvedOrgId`, or, when `seesEveryRowStatus`, always (with the status and
 * result only for a row the caller is not involved in).
 */
export interface InspectionFilter {
  readonly involvedOrgId: string;
  readonly seesEveryRowStatus: boolean;
}

export function visibleInspections(caller: InspectionCaller): InspectionFilter {
  return { involvedOrgId: caller.organisationId, seesEveryRowStatus: caller.clientSide };
}

/** What the caller may see of one request: the full record, only its status and result, or nothing. */
export function inspectionVisibility(
  caller: InspectionCaller,
  row: InspectionInvolvement,
): InspectionVisibility {
  const involved = [row.ownerOrgId, row.counterpartOrgId, row.packageOrgId].includes(
    caller.organisationId,
  );
  if (involved) return 'full';
  return caller.clientSide ? 'status_and_result' : 'hidden';
}

/** Whether the caller may see a request at all (the filter of `visibleInspections`, applied to one row). */
export function canSeeInspection(caller: InspectionCaller, row: InspectionInvolvement): boolean {
  return inspectionVisibility(caller, row) !== 'hidden';
}

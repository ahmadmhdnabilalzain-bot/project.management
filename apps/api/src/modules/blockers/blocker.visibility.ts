import { BLOCKER_OVERSIGHT_PARTY_TYPES, type PartyType } from '@pm/contracts';
import {
  decide,
  disciplineKey,
  type Permission,
  type Principal,
  type ResourceContext,
} from '@pm/policy';
import type { BlockerViewer } from './blocker.model.js';

/** The caller's organisation on one project, read from its participations. */
export interface Participation {
  readonly partyType: PartyType;
  readonly status: 'active' | 'suspended';
}

export interface Standing {
  /** A suspended organisation reads and never writes (leader ruling section 15). */
  readonly active: boolean;
  /** Client side, consultant side or main contractor: every blocker, and raising for others. */
  readonly oversees: boolean;
}

/** `null`: the organisation has no part in the project, which answers like a missing project. */
export function standingOf(participations: readonly Participation[]): Standing | null {
  if (participations.length === 0) return null;
  const active = participations.filter((party) => party.status === 'active');
  // A suspended appointment never adds reach to an organisation that is active in another one.
  const counted = active.length > 0 ? active : participations;
  return {
    active: active.length > 0,
    oversees: counted.some((party) => BLOCKER_OVERSIGHT_PARTY_TYPES.includes(party.partyType)),
  };
}

/** Stands for "a discipline the caller holds no limit to". A real code never holds a space. */
export const ANOTHER_DISCIPLINE = 'another discipline';

/** Where a record sits: the two attributes a role can be limited by (A3, A4). */
export interface BlockerPlacement {
  readonly locationPath?: string | null | undefined;
  /** `null` or absent: the blocker concerns every discipline at its location. */
  readonly discipline?: string | null | undefined;
}

/** One entry per discipline the caller's roles name, however each role spells it. */
function ownDisciplines(principal: Principal): readonly string[] {
  return [...new Set(principal.assignments.flatMap((a) => a.disciplines ?? []).map(disciplineKey))];
}

/**
 * The attributes the policy decides on, as one or more readings of the same record. Party reach is
 * settled by the standing and the SQL filter first, so the caller's organisation is given as the
 * assigned one: an own-organisation role then passes on rows that filter already lets through,
 * and location (A4) still narrows.
 *
 * A blocker without a discipline concerns everyone at its location (design section 3), so it is
 * also read once per discipline of the caller: a discipline-limited role passes the discipline
 * check on its own reading and is still held to its locations. The policy engine is unchanged.
 */
export function blockerResources(
  principal: Principal,
  projectId: string,
  { locationPath, discipline }: BlockerPlacement = {},
): readonly [ResourceContext, ...ResourceContext[]] {
  const base: ResourceContext = {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    ...(locationPath === undefined || locationPath === null ? {} : { locationPath }),
  };
  if (discipline !== undefined && discipline !== null) return [{ ...base, discipline }];
  return [base, ...ownDisciplines(principal).map((own) => ({ ...base, discipline: own }))];
}

const allows = (principal: Principal, permission: Permission, resource: ResourceContext): boolean =>
  decide({ principal, permission, resource }).effect === 'allow';

/** The single-record check. The SQL filter of lists and counts is built from it. */
export function may(
  viewer: BlockerViewer,
  permission: Permission,
  placement: BlockerPlacement = {},
): boolean {
  const { principal, projectId } = viewer;
  return blockerResources(principal, projectId, placement).some((resource) =>
    allows(principal, permission, resource),
  );
}

/**
 * Reads and replays have no single location, and a location-limited role (A4) is refused a
 * resource without one. So the guard asks "may the caller do this anywhere in the project": the
 * project as a whole first, then each of the caller's own locations. Gives the first reading that
 * is allowed, else the plain project. The service then filters row by row.
 */
export function anywhere(
  principal: Principal,
  projectId: string,
  permission: Permission,
): ResourceContext {
  const paths = [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])];
  const readings = paths.flatMap((locationPath) =>
    blockerResources(principal, projectId, { locationPath }),
  );
  const allowed = readings.find((resource) => allows(principal, permission, resource));
  return allowed ?? blockerResources(principal, projectId)[0];
}

/** Whether the viewer holds the permission somewhere in the project. */
export function mayAnywhere(viewer: BlockerViewer, permission: Permission): boolean {
  const { principal, projectId } = viewer;
  return allows(principal, permission, anywhere(principal, projectId, permission));
}

/** The places at which blockers of one discipline are visible. */
export interface VisiblePlaces {
  readonly locationIds: readonly string[];
  /** Whether blockers that name only an activity are visible. */
  readonly unlocated: boolean;
}

/** The mandatory argument of every read: nothing outside it reaches a row, a page or a count. */
export interface BlockerVisibility {
  readonly orgId: string;
  readonly oversees: boolean;
  /** Blockers without a discipline. */
  readonly undisciplined: VisiblePlaces;
  /** Blockers of a discipline the caller is limited to, per code. */
  readonly own: ReadonlyMap<string, VisiblePlaces>;
  /** Blockers of any other discipline. */
  readonly other: VisiblePlaces;
}

/** Applies the single-record check to every location and discipline the filter can meet. */
export function visibilityOf(
  viewer: BlockerViewer,
  { orgId, oversees }: { orgId: string; oversees: boolean },
  places: readonly { readonly locationId: string; readonly path: string }[],
): BlockerVisibility {
  const at = (discipline: string | null): VisiblePlaces => ({
    locationIds: places
      .filter((place) => may(viewer, 'blocker:view', { locationPath: place.path, discipline }))
      .map((place) => place.locationId),
    unlocated: may(viewer, 'blocker:view', { discipline }),
  });
  return {
    orgId,
    oversees,
    undisciplined: at(null),
    own: new Map(ownDisciplines(viewer.principal).map((code) => [code, at(code)])),
    other: at(ANOTHER_DISCIPLINE),
  };
}

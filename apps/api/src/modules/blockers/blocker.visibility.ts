import { BLOCKER_OVERSIGHT_PARTY_TYPES, type PartyType } from '@pm/contracts';
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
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

/**
 * The attributes the policy decides on. Party reach is settled by the standing and the SQL filter
 * first, so the caller's organisation is given as the assigned one: an own-organisation role then
 * passes on rows that filter already lets through, and location (A4) still narrows.
 */
export function blockerResource(
  principal: Principal,
  projectId: string,
  locationPath?: string | null,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    ...(locationPath === undefined || locationPath === null ? {} : { locationPath }),
  };
}

export function may(
  viewer: BlockerViewer,
  permission: Permission,
  locationPath?: string | null,
): boolean {
  const resource = blockerResource(viewer.principal, viewer.projectId, locationPath);
  return decide({ principal: viewer.principal, permission, resource }).effect === 'allow';
}

/**
 * Reads and replays have no single location, and a location-limited role (A4) is refused a resource without
 * one. So the guard asks "may the caller do this anywhere in the project": the project as a whole
 * first, then each of the caller's own locations. The service then filters row by row.
 */
export function anywhere(
  principal: Principal,
  projectId: string,
  permission: Permission,
): ResourceContext {
  const paths = [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])];
  const candidates = paths.map((path) => blockerResource(principal, projectId, path));
  const allowed = candidates.find(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );
  return allowed ?? blockerResource(principal, projectId);
}

/** Whether the viewer holds the permission somewhere in the project. */
export function mayAnywhere(viewer: BlockerViewer, permission: Permission): boolean {
  const resource = anywhere(viewer.principal, viewer.projectId, permission);
  return decide({ principal: viewer.principal, permission, resource }).effect === 'allow';
}

/** The mandatory argument of every read: nothing outside it reaches a row, a page or a count. */
export interface BlockerVisibility {
  readonly orgId: string;
  readonly oversees: boolean;
  /** Locations the policy lets the viewer see blockers at. */
  readonly locationIds: readonly string[];
  /** Whether blockers that name only an activity are visible. */
  readonly unlocated: boolean;
}

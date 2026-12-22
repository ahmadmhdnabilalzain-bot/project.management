import { type Principal, ROLE_IDS, type RoleId } from '@pm/policy';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';

/** One user's seat on one project, as the tables hold it. */
export interface Participation {
  readonly tenantId: string;
  readonly userId: string;
  readonly projectId: string;
  readonly participantId: string;
  readonly organisationId: string;
  readonly partyType: string;
  readonly participantStatus: string;
  /** Null when the user has no live membership of the participant's organisation. */
  readonly membershipStatus: string | null;
  readonly roles: readonly { readonly roleKey: string; readonly abacConditions: unknown }[];
}

export interface SeatPrincipal {
  readonly principal: Principal;
  readonly scope: RequestScope;
  /** Role keys left out because they cannot be applied safely; the caller logs them. */
  readonly ignoredRoles: readonly string[];
}

/** Subcontractors and suppliers are records only and never sign in (L-061), so they are not listed. */
const LOGIN_PARTY_TYPES = ['developer', 'consultant', 'contractor'] as const;
const ROLES: ReadonlySet<string> = new Set(ROLE_IDS);

const isRoleId = (key: string): key is RoleId => ROLES.has(key);

/** No value format is defined for conditions yet, and ignoring one would widen access. */
const hasNoConditions = (conditions: unknown): boolean =>
  typeof conditions === 'object' && conditions !== null && Object.keys(conditions).length === 0;

/** The policy principal and request scope of a seat, or null when the seat gives no access. */
export function principalFor(seat: Participation): SeatPrincipal | null {
  const partyType = LOGIN_PARTY_TYPES.find((type) => type === seat.partyType);
  if (
    partyType === undefined ||
    seat.participantStatus !== 'active' ||
    seat.membershipStatus !== 'active'
  ) {
    return null;
  }
  const { tenantId, userId, projectId, participantId, organisationId } = seat;
  const assignments: Principal['assignments'][number][] = [];
  const ignoredRoles: string[] = [];
  for (const { roleKey, abacConditions } of seat.roles) {
    if (isRoleId(roleKey) && hasNoConditions(abacConditions)) {
      assignments.push({ roleId: roleKey, scope: { level: 'project', projectId } });
    } else {
      ignoredRoles.push(roleKey);
    }
  }
  return {
    principal: { userId, tenantId, orgId: organisationId, partyType, assignments },
    scope: {
      tenantId,
      projectId,
      partyOrgId: organisationId,
      participantId,
      principalKeys: [`user:${userId}`, `participant:${participantId}`],
    },
    ignoredRoles,
  };
}

import { PARTY_TYPES, partyClassOf } from '@pm/contracts';
import { isCompanyOnlyRole, type Principal, ROLE_IDS, type RoleId } from '@pm/policy';
import { roleLists } from './role-conditions.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';

/** One user's seat on one project, as the tables hold it. */
export interface Participation {
  readonly tenantId: string;
  readonly userId: string;
  readonly projectId: string;
  readonly participantId: string;
  readonly organisationId: string;
  /** The company is the one that owns this installation; anything but `true` is a guest. */
  readonly tenantOwned?: boolean;
  /** The party type id of the participation, from the party catalogue. */
  readonly partyType: string;
  readonly accessMode: string;
  readonly participantStatus: string;
  /** Null when the user has no live membership of the participant's organisation. */
  readonly membershipStatus: string | null;
  readonly roles: readonly { readonly roleKey: string; readonly abacConditions: unknown }[];
  /** Current path of each live location the roles name, by node id. */
  readonly locationPaths: ReadonlyMap<string, string>;
}

export interface SeatPrincipal {
  readonly principal: Principal;
  readonly scope: RequestScope;
  /** Role keys left out because they cannot be applied safely; the caller logs them. */
  readonly ignoredRoles: readonly string[];
}

const ROLES: ReadonlySet<string> = new Set(ROLE_IDS);

/** `withScope` takes at most 64 keys; two of them are the user and the participation. */
const MAX_ROLE_KEYS = 62;

const isRoleId = (key: string): key is RoleId => ROLES.has(key);

/**
 * A role key names the participation that holds the role: two companies on one project can have
 * the same role, and a record granted to one of them must not open to the other.
 */
function principalKeys(userId: string, participantId: string, roles: readonly string[]): string[] {
  const roleKeys = [...new Set(roles)]
    .sort()
    .slice(0, MAX_ROLE_KEYS)
    .map((role) => `role:${participantId}:${role}`);
  return [`participant:${participantId}`, ...roleKeys, `user:${userId}`];
}

/**
 * The one place that turns a seat into the policy principal and the request scope, or null when
 * the seat gives no access. Row security trusts the scope as it comes, so nothing else may set it.
 */
export function principalFor(seat: Participation): SeatPrincipal | null {
  const partyTypeId = PARTY_TYPES.find((type) => type === seat.partyType);
  // A record-only party never yields a principal (L-061).
  if (
    partyTypeId === undefined ||
    seat.accessMode !== 'user' ||
    (seat.participantStatus !== 'active' && seat.participantStatus !== 'suspended') ||
    seat.membershipStatus !== 'active'
  ) {
    return null;
  }
  const { tenantId, userId, projectId, participantId, organisationId } = seat;
  const assignments: Principal['assignments'][number][] = [];
  const ignoredRoles: string[] = [];
  for (const { roleKey, abacConditions } of seat.roles) {
    const lists = isRoleId(roleKey) ? roleLists(abacConditions, seat.locationPaths) : null;
    // An administrator's or auditor's role on a seat would reach past the party's ceiling (RULINGS 15).
    if (isRoleId(roleKey) && !isCompanyOnlyRole(roleKey) && lists !== null) {
      assignments.push({ roleId: roleKey, scope: { level: 'project', projectId }, ...lists });
    } else {
      ignoredRoles.push(roleKey);
    }
  }
  return {
    principal: {
      userId,
      tenantId,
      orgId: organisationId,
      partyType: partyClassOf(partyTypeId),
      partyTypeId,
      assignments,
      ...(seat.tenantOwned === true ? { hostTenant: true } : {}),
      ...(seat.participantStatus === 'suspended' ? { suspended: true } : {}),
    },
    scope: {
      tenantId,
      projectId,
      partyOrgId: organisationId,
      participantId,
      userId,
      principalKeys: principalKeys(
        userId,
        participantId,
        assignments.map((assignment) => assignment.roleId),
      ),
    },
    ignoredRoles,
  };
}

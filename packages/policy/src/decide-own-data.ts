import { type Decision, type Principal, ReasonCode } from './model.js';

/**
 * Own-data permissions that are not baseline, each with why any active member may still use it.
 * Adding one is a security decision: its route may return only rows that name the person.
 */
export const NAMED_ROW_PERMISSIONS = {
  // Leader ruling for M06-2a: a person sees the invitations that name them, whatever their role.
  // Opening the meeting itself still needs the permission, and this never makes it baseline.
  'meeting:view':
    'GET /v1/me/meetings returns only meetings whose attendee row names the person, and only what an invitation says.',
} as const;

/**
 * The permissions that open a person's own data, such as their notification feed. Such data
 * belongs to no project and no record, so `decide` has no resource to judge. Each entry is a
 * baseline permission (spec 01 section 3.3.1) or one of `NAMED_ROW_PERMISSIONS`, and its routes
 * must take the person from the principal only.
 */
export const OWN_DATA_PERMISSIONS = [
  'notification:view',
  'my_work:read',
  'meeting:view',
  // A scanned code names no project; the service then decides on the caller's seat there.
  'qr_code:scan',
] as const;

export type OwnDataPermission = (typeof OWN_DATA_PERMISSIONS)[number];

export interface OwnDataInput {
  readonly principal: Principal;
  readonly permission: OwnDataPermission;
  /** The person holds a live membership of the organisation they act for. */
  readonly activeMember: boolean;
}

const decision = (effect: Decision['effect'], reason: ReasonCode): Decision => ({
  effect,
  visibility: 'visible',
  reason,
  maskedFields: [],
});

/**
 * Whether a person may use their own data. The baseline belongs to the membership, so an active
 * member needs no role. An explicit deny on any assignment still wins, whatever its scope.
 */
export function decideOwnData({ principal, permission, activeMember }: OwnDataInput): Decision {
  if (!(OWN_DATA_PERMISSIONS as readonly string[]).includes(permission)) {
    return decision('deny', ReasonCode.UnknownPermission);
  }
  if (principal.assignments.some((assignment) => assignment.deny?.includes(permission))) {
    return decision('deny', ReasonCode.ExplicitDeny);
  }
  return activeMember
    ? decision('allow', ReasonCode.Allowed)
    : decision('deny', ReasonCode.NoGrant);
}

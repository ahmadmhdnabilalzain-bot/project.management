import { type Decision, type Principal, ReasonCode } from './model.js';

/**
 * The permissions that open a person's own data, such as their notification feed. Such data
 * belongs to no project and no record, so `decide` has no resource to judge. Every entry must be
 * a baseline permission (spec 01 section 3.3.1), and its routes must take the person from the
 * principal only.
 */
export const OWN_DATA_PERMISSIONS = ['notification:view'] as const;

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

import { grants, partyOk, roleOf } from './decision-rules.js';
import type { Permission } from './generated/catalogue.js';
import { type Decision, type Principal, ReasonCode } from './model.js';

/**
 * The permissions that read a tenant's shared reference lists. Such a list belongs to no project,
 * discipline, location or company, so `decide` has no resource to judge: a role held on one project
 * would be refused for naming none. Every entry says who reads it:
 *
 * - `member`: every active member, with or without a role. Only for a baseline permission.
 * - `holder`: an active member holding it through any assignment, at any scope.
 *
 * Adding an entry is a security decision: `decide-reference.test.ts` pins this table. Writes are
 * never here: they go through `decide`.
 */
export const REFERENCE_PERMISSIONS = {
  'document_type:view': 'member',
  'document_requirement:view': 'holder',
} as const satisfies Readonly<Partial<Record<Permission, 'member' | 'holder'>>>;

export type ReferencePermission = keyof typeof REFERENCE_PERMISSIONS;

export interface ReferenceInput {
  readonly principal: Principal;
  readonly permission: ReferencePermission;
  /** The person holds a live membership of the organisation they act for. */
  readonly activeMember: boolean;
}

const decision = (effect: Decision['effect'], reason: ReasonCode): Decision => ({
  effect,
  visibility: 'visible',
  reason,
  maskedFields: [],
});

/** Whether a person may read a shared reference list. An explicit deny on any assignment wins. */
export function decideReference({ principal, permission, activeMember }: ReferenceInput): Decision {
  if (!Object.hasOwn(REFERENCE_PERMISSIONS, permission)) {
    return decision('deny', ReasonCode.UnknownPermission);
  }
  if (principal.assignments.some((assignment) => assignment.deny?.includes(permission))) {
    return decision('deny', ReasonCode.ExplicitDeny);
  }
  const held =
    REFERENCE_PERMISSIONS[permission] === 'member' ||
    principal.assignments.some((assignment) => {
      const role = roleOf(assignment);
      return role !== undefined && grants(assignment, permission) && partyOk(role, principal);
    });
  return activeMember && held
    ? decision('allow', ReasonCode.Allowed)
    : decision('deny', ReasonCode.NoGrant);
}

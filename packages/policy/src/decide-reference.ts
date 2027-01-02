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
  /**
   * The person's project seats for that organisation, one principal each: a company can have a
   * different party type on each project, and a role counts only for the seat that holds it.
   */
  readonly seats?: readonly Principal[] | undefined;
  /**
   * Set by a route that shows more than the list every member may read: the permission must then
   * come with a role, whatever the table above says.
   */
  readonly throughRole?: boolean | undefined;
}

const decision = (effect: Decision['effect'], reason: ReasonCode): Decision => ({
  effect,
  visibility: 'visible',
  reason,
  maskedFields: [],
});

/** Whether a person may read a shared reference list. An explicit deny on any assignment wins. */
export function decideReference(input: ReferenceInput): Decision {
  const { principal, permission, activeMember, seats = [], throughRole = false } = input;
  const holders = [principal, ...seats];
  if (!Object.hasOwn(REFERENCE_PERMISSIONS, permission)) {
    return decision('deny', ReasonCode.UnknownPermission);
  }
  if (holders.some((one) => one.assignments.some(({ deny }) => deny?.includes(permission)))) {
    return decision('deny', ReasonCode.ExplicitDeny);
  }
  const held =
    (!throughRole && REFERENCE_PERMISSIONS[permission] === 'member') ||
    holders.some((one) =>
      one.assignments.some((assignment) => {
        const role = roleOf(assignment);
        return role !== undefined && grants(assignment, permission) && partyOk(role, one);
      }),
    );
  return activeMember && held
    ? decision('allow', ReasonCode.Allowed)
    : decision('deny', ReasonCode.NoGrant);
}

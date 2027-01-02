/**
 * A company that checks its own action (decision of the leader on the review of M06-4a): the person
 * who reported it does not accept it, as soon as a colleague may; otherwise the acceptance is
 * written as self-checked.
 */
import { type Permission, type Principal, ROLE_GRANTS, ROLE_IDS } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActionRow } from '../minutes/minutes.repository.js';
import type { ActionsRepository } from './actions.repository.js';

const ACCEPTING: Permission = 'meeting_action:close';
const acceptingRoles = ROLE_IDS.filter((role) => ROLE_GRANTS[role].permissions.includes(ACCEPTING));

export interface SelfCheck {
  /** Accepting now would be the company accepting its own work with nobody else's report. */
  readonly selfChecked: boolean;
  /** The person reported it and a colleague may accept: it is not theirs to accept. */
  readonly leftToAColleague: boolean;
}

const NOT_ITS_OWN: SelfCheck = { selfChecked: false, leftToAColleague: false };

export async function selfCheckOf(
  tx: TenantTransaction,
  actions: Pick<ActionsRepository, 'reporter' | 'hasOtherSeated'>,
  { orgId, userId }: Pick<Principal, 'orgId' | 'userId'>,
  action: Pick<ActionRow, 'id' | 'projectId' | 'status' | 'assigneeOrgId' | 'checkOrgId'>,
): Promise<SelfCheck> {
  if (action.checkOrgId !== orgId || action.assigneeOrgId !== orgId) return NOT_ITS_OWN;
  const reporter =
    action.status === 'reported_done' ? await actions.reporter(tx, action.id) : undefined;
  if (reporter !== userId) return { ...NOT_ITS_OWN, selfChecked: reporter === undefined };
  const colleague = await actions.hasOtherSeated(tx, action.projectId, {
    orgId,
    userId,
    roles: acceptingRoles,
  });
  return { selfChecked: !colleague, leftToAColleague: colleague };
}

/**
 * A company that checks its own action (decision of the leader on the review of M06-4a): the same
 * person does not report and accept, as soon as a colleague may accept; otherwise the acceptance is
 * written as self-checked. Accepting without any report would be both in one step, so a company
 * with a colleague reports first.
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
  /** No report by somebody else, and a colleague may accept: not theirs to accept. */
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
  // The last report counts, also after it was sent back: otherwise one person could report,
  // send back and then accept their own work.
  const reporter = await actions.reporter(tx, action.id);
  if (reporter !== undefined && reporter !== userId) return NOT_ITS_OWN;
  const colleague = await actions.hasOtherSeated(tx, action.projectId, {
    orgId,
    userId,
    roles: acceptingRoles,
  });
  return { selfChecked: !colleague, leftToAColleague: colleague };
}

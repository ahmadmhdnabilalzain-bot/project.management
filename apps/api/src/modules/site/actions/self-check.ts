/**
 * A company that checks its own action (decision of the leader on the review of M06-4a): the same
 * person does not report and accept, as soon as a colleague may accept; otherwise the acceptance is
 * written as self-checked. Accepting without any report would be both in one step, so a company
 * with a colleague reports first.
 */
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ParticipationRepository, principalFor } from '../../auth-session/index.js';
import type { ActionRow } from '../minutes/minutes.repository.js';
import { mayDecideActions } from './actions.access.js';
import type { ActionsRepository } from './actions.repository.js';

const participations = new ParticipationRepository();

export interface SelfCheck {
  /** Accepting now would be the company accepting its own work with nobody else's report. */
  readonly selfChecked: boolean;
  /** No report by somebody else, and a colleague may accept: not theirs to accept. */
  readonly leftToAColleague: boolean;
}

const NOT_ITS_OWN: SelfCheck = { selfChecked: false, leftToAColleague: false };

type Colleagues = Pick<ActionsRepository, 'signedInColleagues'>;

/** A colleague is waited for only if they can sign in and may accept, as their request would. */
async function aColleagueMayAccept(
  tx: TenantTransaction,
  actions: Colleagues,
  { tenantId, orgId, userId }: Pick<Principal, 'tenantId' | 'orgId' | 'userId'>,
  projectId: string,
): Promise<boolean> {
  for (const colleague of await actions.signedInColleagues(tx, projectId, { orgId, userId })) {
    const seat = await participations.loadParticipation(tx, tenantId, colleague, projectId);
    const principal = seat === null ? null : principalFor(seat)?.principal;
    if (principal && principal.suspended !== true && mayDecideActions(principal, projectId)) {
      return true;
    }
  }
  return false;
}

/** Whether somebody else of the caller's company may accept on a project. */
export type ColleagueLookup = (projectId: string) => Promise<boolean>;

/** Asks once per project, however many actions of it are judged with this lookup. */
export function colleagueLookup(
  tx: TenantTransaction,
  actions: Colleagues,
  person: Pick<Principal, 'tenantId' | 'orgId' | 'userId'>,
): ColleagueLookup {
  const answers = new Map<string, Promise<boolean>>();
  return (projectId) => {
    const known = answers.get(projectId) ?? aColleagueMayAccept(tx, actions, person, projectId);
    answers.set(projectId, known);
    return known;
  };
}

export async function selfCheckOf(
  tx: TenantTransaction,
  actions: Colleagues & Pick<ActionsRepository, 'reporter'>,
  person: Pick<Principal, 'tenantId' | 'orgId' | 'userId'>,
  action: Pick<ActionRow, 'id' | 'projectId' | 'status' | 'assigneeOrgId' | 'checkOrgId'>,
  mayAColleague: ColleagueLookup = colleagueLookup(tx, actions, person),
): Promise<SelfCheck> {
  const { orgId, userId } = person;
  if (action.checkOrgId !== orgId || action.assigneeOrgId !== orgId) return NOT_ITS_OWN;
  // The last report counts, also after it was sent back: otherwise one person could report,
  // send back and then accept their own work.
  const reporter = await actions.reporter(tx, action.id);
  if (reporter !== undefined && reporter !== userId) return NOT_ITS_OWN;
  const colleague = await mayAColleague(action.projectId);
  return { selfChecked: !colleague, leftToAColleague: colleague };
}

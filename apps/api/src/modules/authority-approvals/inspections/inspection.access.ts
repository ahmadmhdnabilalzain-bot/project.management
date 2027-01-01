/**
 * Who may do what on a visit (design §3.1 and §3.2, L-061). The main contractor requests it and
 * hosts it; every member of the project reads it.
 */
import { decide, type Permission } from '@pm/policy';
import { type Caller, may, registerResource } from '../register/authority.access.js';
import {
  allowsReinspection,
  nextStatus,
  type VisitCommand,
  type VisitResult,
  type VisitStatus,
} from '../domain/inspection.js';
import type { ActionRow, VisitRow } from './inspection.repository.js';

export const mayRequest = (caller: Caller): boolean =>
  caller.principal.partyTypeId === 'main_contractor' && may(caller, 'authority_inspection:create');

export const isHost = (caller: Caller, visit: VisitRow): boolean =>
  visit.hostOrgId === caller.principal.orgId;

export const mayRun = (caller: Caller, visit: VisitRow): boolean =>
  isHost(caller, visit) && may(caller, 'authority_inspection:edit');

export const mayRecord = (caller: Caller, visit: VisitRow): boolean =>
  isHost(caller, visit) && may(caller, 'authority_inspection:record_result');

/** An action is judged as the assigned company's record, so a company reaches only its own. */
const mayOnAction = (
  { principal, projectId }: Caller,
  permission: Permission,
  action: ActionRow,
): boolean =>
  decide({
    principal,
    permission,
    resource: {
      ...registerResource(principal, projectId),
      ownerOrgId: action.assignedOrgId,
      assignedOrgId: action.assignedOrgId,
    },
  }).effect === 'allow';

/** The company the action is for, or the host: a subcontractor without a login has no button. */
export const mayMarkDone = (caller: Caller, action: ActionRow, visit: VisitRow): boolean =>
  (action.assignedOrgId === caller.principal.orgId || isHost(caller, visit)) &&
  mayOnAction(caller, 'authority_inspection:action_done', action);

/**
 * The resident engineer's side or the project director confirms the work or sends it back, never
 * the one who marked it done (R-54). The contractor does not sign off its own side's work.
 */
export const mayConfirm = (caller: Caller, action: ActionRow): boolean =>
  action.doneBy !== caller.principal.userId &&
  mayOnAction(caller, 'authority_inspection:close_action', action);

/** The next attempt is the chain's own host's: another main contractor follows none of it. */
export const mayReinspect = (caller: Caller, visit: VisitRow): boolean =>
  isHost(caller, visit) && mayRequest(caller);

/** What the screen may offer on a visit. The commands check the same rules again. */
export function visitMay(caller: Caller, visit: VisitRow, isLatest: boolean) {
  const takes = (command: VisitCommand): boolean =>
    nextStatus(visit.status as VisitStatus, command) !== null;
  return {
    schedule: takes('schedule') && mayRun(caller, visit),
    markHeld: takes('mark_held') && mayRun(caller, visit),
    recordResult: takes('record_result') && mayRecord(caller, visit),
    cancel: takes('cancel') && mayRun(caller, visit),
    reinspect:
      isLatest &&
      allowsReinspection(visit.result as VisitResult | null) &&
      mayReinspect(caller, visit),
    addAttendee: visit.status !== 'cancelled' && mayRun(caller, visit),
  };
}

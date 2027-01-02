/** Who may do what with a penalty (design §3.2, L-061). */
import { type Caller, may } from '../register/authority.access.js';
import type { VisitRow } from '../inspections/inspection.repository.js';
import type { PenaltyRow } from './penalty.repository.js';

/** The penalty is typed from the notice by the company that received the visit. */
export const mayRecordPenalty = (caller: Caller, visit: VisitRow): boolean =>
  visit.hostOrgId === caller.principal.orgId && may(caller, 'authority_inspection:record_result');

/** A visit that took place and has its result is the only one a penalty follows. */
export const takesPenalty = (visit: VisitRow): boolean =>
  visit.status === 'result_recorded' && visit.result !== 'not_held';

/** The host or the penalised company types the amount; `granted` is who may read it. */
export const mayRecordAmount = (
  caller: Caller,
  visit: VisitRow,
  penalty: PenaltyRow,
  granted: readonly string[],
): boolean => {
  const own = caller.principal.orgId;
  return (
    (own === visit.hostOrgId || own === penalty.issuedToOrgId) &&
    granted.includes(own) &&
    may(caller, 'authority_inspection:record_result')
  );
};

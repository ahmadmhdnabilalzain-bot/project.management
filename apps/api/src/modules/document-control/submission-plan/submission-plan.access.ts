/**
 * Who reads and who writes the schedule (design M23 section 3.1). The main contractor plans its own
 * submissions. A contractor reads only its own rows; the consultants and the client read all.
 */
import { PARTY_TYPE_CATALOGUE, partyTypeSchema } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { mayOnSomeSubmittal } from '../submittals/submittal.resource.js';

export interface PlanCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  /** `own` for a contractor: another contractor's plan is not its business. */
  readonly reads: 'all' | 'own';
  readonly mayPlan: boolean;
}

/** Undefined for a seat whose party type is not in the catalogue: it reads its own rows only. */
function partyClassOf(partyTypeId: string | undefined) {
  const parsed = partyTypeSchema.safeParse(partyTypeId);
  return parsed.success ? PARTY_TYPE_CATALOGUE[parsed.data].class : undefined;
}

export function planCaller(principal: Principal, projectId: string): PlanCaller {
  const partyClass = partyClassOf(principal.partyTypeId);
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    orgId: principal.orgId,
    reads: partyClass === 'developer' || partyClass === 'consultant' ? 'all' : 'own',
    mayPlan:
      principal.partyTypeId === 'main_contractor' &&
      mayOnSomeSubmittal(principal, projectId, 'submittal:create'),
  };
}

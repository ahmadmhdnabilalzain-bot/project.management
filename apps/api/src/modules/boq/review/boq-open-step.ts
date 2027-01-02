/** The approval step of a bill that one person may decide now. The engine decides again on the way in. */
import type { BoqBillDetail, BoqOutcome } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import { DEFAULT_BOQ_CHAIN, EMPLOYER_STEP } from './boq-chain.js';

export type OpenBoqStep = (
  tx: TenantTransaction,
  instanceId: string,
  principal: Principal,
) => Promise<BoqBillDetail['openStep']>;

export const openBoqStep =
  (engine: Pick<WorkflowEngineService, 'get'>): OpenBoqStep =>
  async (tx, instanceId, { userId, orgId }) => {
    const { state } = await engine.get(tx, instanceId);
    const step = state.steps.find(
      (one) =>
        one.status === 'open' &&
        one.candidates.some((who) => who.userId === userId && who.organisationId === orgId),
    );
    const known = DEFAULT_BOQ_CHAIN.stages.find((stage) => stage.step.key === step?.key);
    if (step === undefined || known === undefined) return null;
    const outcomes = known.step.outcomes.map(({ outcome }) => outcome as BoqOutcome);
    return { stepId: step.id, rowVersion: step.rowVersion, outcomes };
  };

export interface BoqReturn {
  readonly outcome: 'revise_and_resubmit' | 'rejected';
  readonly by: 'consultant' | 'employer';
  /** The company of the author; null for a decision nobody's company made. */
  readonly organisationId: string | null;
  readonly reason: string | null;
}

export type LastBoqReturn = (
  tx: TenantTransaction,
  instanceId: string,
) => Promise<BoqReturn | null>;

/** The decision that sent the bill back, when that was the last one of its review. */
export const lastBoqReturn =
  (engine: Pick<WorkflowEngineService, 'decisionsOf'>): LastBoqReturn =>
  async (tx, instanceId) => {
    const last = (await engine.decisionsOf(tx, instanceId)).at(-1);
    if (last?.outcome !== 'revise_and_resubmit' && last?.outcome !== 'rejected') return null;
    return {
      outcome: last.outcome,
      by: last.stepKey === EMPLOYER_STEP ? 'employer' : 'consultant',
      organisationId: last.organisationId,
      reason: last.comment,
    };
  };

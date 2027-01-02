/** The approval step of a bill that one person may decide now. The engine decides again on the way in. */
import type { BoqBillDetail, BoqOutcome } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import { DEFAULT_BOQ_CHAIN } from './boq-chain.js';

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

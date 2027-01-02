import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

export interface OpenStep {
  readonly stepId: string;
  readonly rowVersion: number;
}

/** The open step of a workflow instance, for a person who may decide it. */
export type OpenStepOf = (
  tx: TenantTransaction,
  instanceId: string,
  organisationId: string,
  userId: string,
) => Promise<OpenStep | null>;

export const openStepOf =
  (engine: Pick<WorkflowEngineService, 'get'>): OpenStepOf =>
  async (tx, instanceId, organisationId, userId) => {
    const { state } = await engine.get(tx, instanceId);
    const step = state.steps.find(
      (one) =>
        one.status === 'open' &&
        one.candidates.some(
          (candidate) => candidate.userId === userId && candidate.organisationId === organisationId,
        ),
    );
    return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
  };

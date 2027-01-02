/**
 * The approval of issued minutes as the minutes service sees it: started with the issue, and the
 * open step of a caller who may decide.
 */
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../../../platform/workflow/index.js';
import type { ActorContext } from '../../../platform/workflow/ports.js';
import type { MinutesRepository, MinutesRow } from '../minutes.repository.js';
import {
  ensureMinutesChain,
  MINUTES_APPROVAL_STEP,
  MINUTES_APPROVAL_TEMPLATE_KEY,
} from './minutes-chain.js';
import { MINUTES_RECORD_TYPE } from './minutes.registration.js';

export interface OpenApprovalStep {
  readonly stepId: string;
  readonly rowVersion: number;
}

export class MinutesApproval {
  constructor(
    private readonly engine: Pick<WorkflowEngineService, 'submit' | 'get'>,
    private readonly minutes: Pick<MinutesRepository, 'attachApproval'>,
  ) {}

  /** In the issue's own transaction: minutes are never issued without their approval running. */
  async start(
    tx: TenantTransaction,
    actor: ActorContext,
    issued: { readonly id: string; readonly tenantId: string },
  ): Promise<void> {
    await ensureMinutesChain(tx, issued.tenantId);
    const { state } = await this.engine.submit(tx, {
      actor,
      record: { type: MINUTES_RECORD_TYPE, id: issued.id },
      templateKey: MINUTES_APPROVAL_TEMPLATE_KEY,
      factsPublic: { minutesId: issued.id },
      extraConstraints: [{ stepKey: MINUTES_APPROVAL_STEP, actorNot: ['instance.submitter'] }],
    });
    await this.minutes.attachApproval(tx, issued.id, state.id);
  }

  /** The step the caller may decide now, or null. */
  async openStepOf(
    tx: TenantTransaction,
    row: MinutesRow,
    caller: { readonly userId: string; readonly orgId: string },
  ): Promise<OpenApprovalStep | null> {
    if (row.workflowInstanceId === null || row.ownerOrgId !== caller.orgId) return null;
    const { state } = await this.engine.get(tx, row.workflowInstanceId);
    const step = state.steps.find(
      (one) =>
        one.status === 'open' &&
        one.candidates.some(
          ({ userId, organisationId }) =>
            userId === caller.userId && organisationId === caller.orgId,
        ),
    );
    return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
  }
}

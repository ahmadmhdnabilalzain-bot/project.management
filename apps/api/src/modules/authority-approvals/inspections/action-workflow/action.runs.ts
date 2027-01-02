/** Starts the run of an action on the approval engine and answers its open step. */
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { ActorContext } from '../../../platform/workflow/ports.js';
import type { WorkflowEngineService } from '../../../platform/workflow/workflow-engine.service.js';
import { forbidden, requirementNotFound } from '../../register/authority.errors.js';
import { actionNotOpen } from '../inspection.errors.js';
import type { ActionRow, AuthorityVisitRepository } from '../inspection.repository.js';
import { ACTION_STEPS, ACTION_TEMPLATE_KEY, ensureActionChain } from './action.chain.js';

export const AUTHORITY_ACTION_RECORD_TYPE = 'authority_inspection_action';

export interface ActionRunsDependencies {
  readonly visits: AuthorityVisitRepository;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'get' | 'decide' | 'systemWithdraw'>;
}

export class ActionRuns {
  constructor(private readonly deps: ActionRunsDependencies) {}

  /** A run for a new action, or the next one after the work was sent back. */
  async start(
    tx: TenantTransaction,
    run: { readonly actionId: string; readonly actor: ActorContext },
  ): Promise<void> {
    const { visits, engine } = this.deps;
    const action = await this.action(tx, run.actionId);
    const previous = action.workflowInstanceId;
    if (previous !== null) await this.close(tx, previous);
    await ensureActionChain(tx, action.tenantId);
    const snapshot = await engine.submit(tx, {
      actor: run.actor,
      record: { type: AUTHORITY_ACTION_RECORD_TYPE, id: action.id },
      templateKey: ACTION_TEMPLATE_KEY,
      factsPublic: { actionId: action.id },
      ...(previous === null ? {} : { previousInstanceId: previous }),
    });
    await visits.updateAction(
      tx,
      action.id,
      { workflowInstanceId: snapshot.state.id },
      run.actor.userId,
    );
  }

  /** Starts the next run when the current one has no step left to fix the work in. */
  async ensureFixStep(
    tx: TenantTransaction,
    run: { readonly actionId: string; readonly actor: ActorContext },
  ): Promise<void> {
    const { workflowInstanceId } = await this.action(tx, run.actionId);
    if (workflowInstanceId !== null) {
      const { state } = await this.deps.engine.get(tx, workflowInstanceId);
      const open = state.steps.some((s) => s.key === ACTION_STEPS.fix && s.status === 'open');
      if (open) return;
    }
    await this.start(tx, run);
  }

  /** Answers the open step of the action's run as this person. */
  async decide(
    tx: TenantTransaction,
    answer: {
      readonly actionId: string;
      readonly stepKey: string;
      readonly actor: ActorContext;
      readonly outcome: WorkflowDecisionOutcome;
      readonly comment?: string;
    },
  ): Promise<void> {
    const { engine } = this.deps;
    const { workflowInstanceId } = await this.action(tx, answer.actionId);
    if (workflowInstanceId === null) throw actionNotOpen();
    const { state } = await engine.get(tx, workflowInstanceId);
    const step = state.steps.find((one) => one.key === answer.stepKey && one.status === 'open');
    if (step === undefined) throw actionNotOpen();
    const { userId, organisationId } = answer.actor;
    // Said here, as a plain refusal: the engine hides a step from whoever is not a candidate.
    if (!step.candidates.some((c) => c.userId === userId && c.organisationId === organisationId)) {
      throw forbidden();
    }
    await engine.decide(tx, {
      actor: answer.actor,
      instanceId: workflowInstanceId,
      stepId: step.id,
      outcome: answer.outcome,
      expectedStepRowVersion: step.rowVersion,
      ...(answer.comment === undefined ? {} : { comment: answer.comment }),
    });
  }

  /** A returned run waits for its sender: it is closed, and the next one follows it. */
  private async close(tx: TenantTransaction, instanceId: string): Promise<void> {
    const { engine } = this.deps;
    const { state } = await engine.get(tx, instanceId);
    if (state.status !== 'closed') {
      await engine.systemWithdraw(tx, { instanceId, reasonCode: 'voided' });
    }
  }

  private async action(tx: TenantTransaction, id: string): Promise<ActionRow> {
    const action = await this.deps.visits.findActionInScope(tx, id, { lock: true });
    if (action === null) throw requirementNotFound();
    return action;
  }
}

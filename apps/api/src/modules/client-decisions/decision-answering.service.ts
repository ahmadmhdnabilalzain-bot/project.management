/**
 * What the company asked does with an open decision (design §3.2): answer it, or send it back for
 * other options. The record and its approval move in one transaction, under the row lock.
 */
import type { AnswerDecisionRequest, WorkflowDecisionOutcome } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../platform/workflow/index.js';
import type { DecisionSteps } from './decision-steps.js';
import { answerRequired, notAllowed, notOpen } from './decision.errors.js';
import type { Decision } from './decision.model.js';
import type { DecisionService, DecisionTarget, DecisionWithParts } from './decision.service.js';

export interface AnsweringDependencies {
  readonly steps: DecisionSteps;
  readonly decisions: Pick<DecisionService, 'withParts'>;
  readonly engine: Pick<WorkflowEngineService, 'get' | 'decide'>;
}

export class DecisionAnswering {
  constructor(private readonly dependencies: AnsweringDependencies) {}

  async answer(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
    body: AnswerDecisionRequest,
  ): Promise<DecisionWithParts> {
    const before = await this.asked(tx, target, expectedRowVersion);
    const { options } = await this.dependencies.decisions.withParts(tx, before);
    const choice = before.responseKind === 'choice';
    const chosen = options.find((option) => option.id === body.selectedOptionId);
    if (choice ? chosen === undefined : body.note === undefined || body.selectedOptionId) {
      throw answerRequired();
    }
    await this.dependencies.steps.write(tx, target, before.id, {
      selectedOptionId: chosen?.id ?? null,
      decisionNote: body.note ?? null,
      decisionNoteLang: body.note === undefined ? null : (body.noteLang ?? before.lang),
    });
    await this.decide(tx, target, before, 'approved', body.note);
    return this.dependencies.steps.recorded(tx, target, before, 'client_decision.decided');
  }

  /** "Give us different options": the request goes back to the company that asked. */
  async sendBack(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
    comment: string,
  ): Promise<DecisionWithParts> {
    const before = await this.asked(tx, target, expectedRowVersion);
    // The company that raised it reads why, on the decision itself.
    await this.dependencies.steps.write(tx, target, before.id, {
      decisionNote: comment,
      decisionNoteLang: before.lang,
    });
    await this.decide(tx, target, before, 'revise_and_resubmit', comment);
    return this.dependencies.steps.recorded(tx, target, before, 'client_decision.returned');
  }

  /** The caller answers: theirs is the company asked, and the decision still waits. */
  private async asked(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
  ): Promise<Decision> {
    const decision = await this.dependencies.steps.locked(tx, target, expectedRowVersion);
    if (decision.addressedOrgId !== target.caller.orgId || !target.access.mayAnswer(decision)) {
      throw notAllowed();
    }
    if (decision.status !== 'open') throw notOpen();
    return decision;
  }

  private async decide(
    tx: TenantTransaction,
    target: DecisionTarget,
    decision: Decision,
    outcome: WorkflowDecisionOutcome,
    comment: string | undefined,
  ): Promise<void> {
    const { engine } = this.dependencies;
    if (decision.workflowInstanceId === null) throw notOpen();
    const { state } = await engine.get(tx, decision.workflowInstanceId);
    const step = state.steps.find((candidate) => candidate.status === 'open');
    if (step === undefined) throw notOpen();
    await engine.decide(tx, {
      actor: await this.dependencies.steps.actorOf(tx, target),
      instanceId: state.id,
      stepId: step.id,
      expectedStepRowVersion: step.rowVersion,
      outcome,
      comment,
    });
  }
}

/**
 * The question back (design §3.2): before deciding, the company asked may ask one question of the
 * company that asked, once each time the decision is sent. The decision stays open and may still be
 * decided, which closes the question. The due date never moves (R-CD-3).
 */
import type { AskDecisionQuestionRequest, ReplyDecisionQuestionRequest } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { DecisionSteps } from './decision-steps.js';
import { noQuestion, notAllowed, notOpen, questionAsked } from './decision.errors.js';
import type { Decision } from './decision.model.js';
import type { DecisionTarget, DecisionWithParts } from './decision.service.js';

export class DecisionQuestions {
  constructor(
    private readonly steps: DecisionSteps,
    private readonly clock: { now(): Date },
  ) {}

  async ask(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
    { question, lang }: AskDecisionQuestionRequest,
  ): Promise<DecisionWithParts> {
    const before = await this.open(tx, target, expectedRowVersion);
    if (before.addressedOrgId !== target.caller.orgId || !target.access.mayAnswer(before)) {
      throw notAllowed();
    }
    if (before.questionCycle === before.workflowCycle) throw questionAsked();
    await this.steps.write(tx, target, before.id, {
      questionOpenSince: this.clock.now(),
      questionCycle: before.workflowCycle,
    });
    await this.steps.history(tx, target, before, 'clarification_requested', {
      body: question,
      lang: lang ?? before.lang,
    });
    return this.steps.recorded(tx, target, before, 'client_decision.clarification_requested');
  }

  async reply(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
    { reply, lang }: ReplyDecisionQuestionRequest,
  ): Promise<DecisionWithParts> {
    const before = await this.open(tx, target, expectedRowVersion);
    if (!target.access.mayEdit(before)) throw notAllowed();
    if (before.questionOpenSince === null) throw noQuestion();
    await this.steps.write(tx, target, before.id, { questionOpenSince: null });
    await this.steps.history(tx, target, before, 'replied', {
      body: reply,
      lang: lang ?? before.lang,
    });
    return this.steps.recorded(tx, target, before, 'client_decision.replied');
  }

  private async open(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
  ): Promise<Decision> {
    const decision = await this.steps.locked(tx, target, expectedRowVersion);
    if (decision.status !== 'open') throw notOpen();
    return decision;
  }
}

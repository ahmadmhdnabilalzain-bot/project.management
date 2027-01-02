import { randomUUID } from 'node:crypto';
import { answerSubmittalClarificationRoute, type SubmittalDetail } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import type { CommandRequest, CreatedSubmittal } from './submittal.commands.js';
import { notAllowed, notFound } from './submittal.errors.js';
import { toSubmittalDetail } from './submittal.mapper.js';
import type { Submittal } from './submittal.model.js';
import type { SubmittalRepository } from './submittal.repository.js';
import { submittalClarificationAnswers } from './submittal.schema.js';

export interface ClarificationAnswerRequest extends Omit<CommandRequest, 'ifMatch'> {
  readonly stepId: string;
  readonly answer: string;
}

export interface ClarificationDependencies {
  readonly repository: Pick<SubmittalRepository, 'find'>;
  readonly engine: Pick<WorkflowEngineService, 'reply'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

/**
 * The submitting company answers a reviewer's question (ADR-0014 D3): the words are kept here, and
 * the engine resumes the same step with the time it had left. Both commit with the idempotency key.
 */
export class SubmittalClarificationService {
  constructor(private readonly dependencies: ClarificationDependencies) {}

  async answer(request: ClarificationAnswerRequest): Promise<CreatedSubmittal> {
    const { caller, scope, projectId, submittalId, access, stepId, answer } = request;
    const key = parseIdempotencyKey(request.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { partyOrgId, participantId } = scope;
    if (partyOrgId === undefined || participantId === undefined) {
      throw new Error('The request scope names no seat on the project.');
    }
    const actor = { userId: caller.userId, organisationId: partyOrgId, participantId };
    const { response, replayed } = await this.dependencies.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: answerSubmittalClarificationRoute.path,
          pathParams: { projectId, submittalId },
          body: { stepId, answer },
        }),
      },
      async (tx) => {
        const before = await this.assertMayAnswer(tx, request);
        const step = before.reviewSteps.find((candidate) => candidate.stepId === stepId);
        if (step === undefined) throw notFound();
        const answerId = randomUUID();
        // The engine refuses when no question waits, and the row rolls back with it.
        await tx.insert(submittalClarificationAnswers).values({
          id: answerId,
          tenantId: caller.tenantId,
          projectId,
          submittalRevisionId: before.revisionId,
          workflowStepId: stepId,
          answer,
          createdBy: caller.userId,
        });
        await this.dependencies.engine.reply(tx, {
          actor,
          instanceId: step.instanceId,
          stepId,
          replyRef: answerId,
        });
        const after = await this.dependencies.repository.find(tx, projectId, submittalId);
        if (after === null) throw notFound();
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: toSubmittalDetail(after, { caller, access }),
        };
      },
      (tx) => this.assertMayAnswer(tx, request),
    );
    if (!replayed) {
      // The words are free text and are never logged.
      this.dependencies.logger.info(
        { projectId, submittalId, stepId, actorUserId: caller.userId },
        'Submittal question answered',
      );
    }
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as SubmittalDetail,
    };
  }

  private async assertMayAnswer(
    tx: TenantTransaction,
    { projectId, access, submittalId }: ClarificationAnswerRequest,
  ): Promise<Submittal> {
    const found = await this.dependencies.repository.find(tx, projectId, submittalId);
    if (found === null || !access.mayView(found)) throw notFound();
    if (!access.maySubmit(found)) throw notAllowed();
    return found;
  }
}

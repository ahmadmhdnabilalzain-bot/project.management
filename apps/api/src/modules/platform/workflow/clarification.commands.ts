import {
  askStepClarificationRoute,
  clarificationRequestSchema,
  type StepDecisionResponse,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import {
  actorOf,
  type StepDecisionCommandRequest,
  type StepDecisionCommandResponse,
  view,
} from './step-decision.commands.js';
import type { StepDecisionService } from './step-decision.service.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

export type ClarificationCommandRequest = Omit<StepDecisionCommandRequest, 'request'>;

export interface ClarificationCommandDependencies {
  readonly decisions: Pick<StepDecisionService, 'assertMayAsk'>;
  readonly engine: Pick<WorkflowEngineService, 'requestClarification'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * A reviewer puts a question to the submitter (ADR-0014 D3). Whoever may decide the step may ask:
 * the same policy check as a decision, on the step's own permission. The answer is the record
 * module's, which keeps its words.
 */
export class ClarificationCommands {
  constructor(private readonly dependencies: ClarificationCommandDependencies) {}

  async ask(request: ClarificationCommandRequest): Promise<StepDecisionCommandResponse> {
    const { principal, scope, projectId, stepId, headers } = request;
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) {
      throw new Error('A required idempotency key is never undefined.');
    }
    const parsed = clarificationRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw RequestValidationError.fromZod(parsed.error);
    }
    const actor = actorOf(principal, scope);
    const { decisions, engine, idempotency, logger } = this.dependencies;
    const asked = { principal, actor, projectId, stepId };
    const result = await idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: askStepClarificationRoute.path,
          pathParams: { projectId, stepId },
          body: request.body,
        }),
        scope,
      },
      async (tx) => {
        const expectedStepRowVersion = parseIfMatch(headers['if-match']);
        const { instanceId } = await decisions.assertMayAsk(tx, asked);
        const snapshot = await engine.requestClarification(tx, {
          actor,
          instanceId,
          stepId,
          expectedStepRowVersion,
          comment: parsed.data.question,
        });
        const step = snapshot.state.steps.find((candidate) => candidate.id === stepId);
        if (step === undefined) throw new Error('The step asked about is not in its cycle.');
        return {
          status: 200,
          headers: {
            etag: formatRowVersionEtag(step.rowVersion),
            'content-type': 'application/json',
          },
          body: view(step),
        };
      },
      (tx) => decisions.assertMayAsk(tx, asked),
    );
    if (!result.replayed) {
      // The question is free text and is never logged.
      logger.info({ projectId, stepId, actorUserId: principal.userId }, 'Workflow question asked');
    }
    return {
      status: result.response.status,
      headers: result.replayed
        ? { ...result.response.headers, 'idempotent-replayed': 'true' }
        : result.response.headers,
      body: result.response.body as StepDecisionResponse,
    };
  }
}

import {
  redateWorkflowStepRoute,
  stepRedateRequestSchema,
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
  view,
  type StepDecisionCommandRequest,
  type StepDecisionCommandResponse,
} from './step-decision.commands.js';
import type { StepRedateService } from './step-redate.service.js';

/** As for a decision, without the request itself: no signature is asked. */
type StepRedateCommandRequest = Omit<StepDecisionCommandRequest, 'request'>;

/** The HTTP-facing command: key, body, claim or replay, then the version and the rules. */
export class StepRedateCommands {
  constructor(
    private readonly redates: Pick<StepRedateService, 'assertMayRedate' | 'redate'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async redate(request: StepRedateCommandRequest): Promise<StepDecisionCommandResponse> {
    const { principal, scope, projectId, stepId, headers } = request;
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const parsed = stepRedateRequestSchema.safeParse(request.body);
    if (!parsed.success) throw RequestValidationError.fromZod(parsed.error);
    const redate = {
      principal,
      actor: actorOf(principal, scope),
      projectId,
      stepId,
      ...parsed.data,
    };
    const result = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: redateWorkflowStepRoute.path,
          pathParams: { projectId, stepId },
          body: request.body,
        }),
        scope,
      },
      async (tx) => {
        const step = await this.redates.redate(tx, {
          ...redate,
          expectedStepRowVersion: parseIfMatch(headers['if-match']),
        });
        return {
          status: 200,
          headers: {
            etag: formatRowVersionEtag(step.rowVersion),
            'content-type': 'application/json',
          },
          body: view(step),
        };
      },
      (tx) => this.redates.assertMayRedate(tx, { ...redate, expectedStepRowVersion: 0 }),
    );
    if (!result.replayed) {
      this.logger.info(
        { projectId, stepId, actorUserId: principal.userId },
        'Workflow step re-dated',
      );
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

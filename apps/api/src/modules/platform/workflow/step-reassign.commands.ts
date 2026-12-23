import {
  reassignWorkflowStepRoute,
  stepReassignRequestSchema,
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
import type { StepReassignService } from './step-reassign.service.js';

/** As for a decision, without the request itself: a reassignment asks for no signature. */
type StepReassignCommandRequest = Omit<StepDecisionCommandRequest, 'request'>;

/**
 * The HTTP-facing command of a reassignment (docs/api/conventions.md sections 4 to 6), shaped like
 * that of a decision: key, body, claim or replay, then the version and the rules.
 */
export class StepReassignCommands {
  constructor(
    private readonly reassignments: Pick<StepReassignService, 'assertMayReassign' | 'reassign'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async reassign(request: StepReassignCommandRequest): Promise<StepDecisionCommandResponse> {
    const { principal, scope, projectId, stepId, headers } = request;
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) {
      throw new Error('A required idempotency key is never undefined.');
    }
    const parsed = stepReassignRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw RequestValidationError.fromZod(parsed.error);
    }
    const reassignment = {
      principal,
      actor: actorOf(principal, scope),
      projectId,
      stepId,
      reason: parsed.data.reason,
    };
    const result = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: reassignWorkflowStepRoute.path,
          pathParams: { projectId, stepId },
          body: request.body,
        }),
        scope,
      },
      async (tx) => {
        const step = await this.reassignments.reassign(tx, {
          ...reassignment,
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
      (tx) =>
        this.reassignments.assertMayReassign(tx, { ...reassignment, expectedStepRowVersion: 0 }),
    );
    if (!result.replayed) {
      this.logger.info(
        { projectId, stepId, actorUserId: principal.userId },
        'Workflow step reassigned',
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

import {
  decideWorkflowStepRoute,
  stepDecisionRequestSchema,
  type StepDecisionResponse,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { StepState } from './domain/state.js';
import type { ActorContext } from './ports.js';
import type { StepDecisionService } from './step-decision.service.js';

export type RequestHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;

export interface StepDecisionCommandResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: StepDecisionResponse;
}

export interface StepDecisionCommandRequest {
  readonly principal: Principal;
  /** The scope of the caller's seat on the project, as the session built it. */
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly stepId: string;
  readonly headers: RequestHeaders;
  readonly body: unknown;
}

export const view = (step: StepState): StepDecisionResponse => ({
  id: step.id,
  key: step.key,
  status: step.status,
  outcome: step.outcome,
  decidedAt: step.decidedAt?.toISOString() ?? null,
  rowVersion: step.rowVersion,
});

/** Who the caller is on the project, read from the seat. Without a seat nothing may be decided. */
export function actorOf(principal: Principal, scope: RequestScope): ActorContext {
  const { partyOrgId, participantId } = scope;
  if (partyOrgId === undefined || participantId === undefined) {
    throw new Error('The request scope names no seat on the project.');
  }
  return { userId: principal.userId, organisationId: partyOrgId, participantId };
}

/**
 * The HTTP-facing command of a step decision (docs/api/conventions.md sections 4 to 6): headers and
 * body shape, then the idempotency claim or replay, then the version and the rules. The key row and
 * the decision commit in one transaction, in the party scope of the caller.
 */
export class StepDecisionCommands {
  constructor(
    private readonly decisions: Pick<StepDecisionService, 'assertMayDecide' | 'decide'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async decide(request: StepDecisionCommandRequest): Promise<StepDecisionCommandResponse> {
    const { principal, scope, projectId, stepId, headers } = request;
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) {
      throw new Error('A required idempotency key is never undefined.');
    }
    const parsed = stepDecisionRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw RequestValidationError.fromZod(parsed.error);
    }
    const actor = actorOf(principal, scope);
    const decision = {
      principal,
      actor,
      projectId,
      stepId,
      outcome: parsed.data.outcome,
      comment: parsed.data.comment,
      signatureEventId: parsed.data.signatureEventId,
    };
    const expectedVersion = (): number => parseIfMatch(headers['if-match']);
    const result = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: decideWorkflowStepRoute.path,
          pathParams: { projectId, stepId },
          body: request.body,
        }),
        scope,
      },
      async (tx) => {
        const step = await this.decisions.decide(tx, {
          ...decision,
          expectedStepRowVersion: expectedVersion(),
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
      // The version plays no part in who may decide, and a replay carries the old one.
      (tx) => this.decisions.assertMayDecide(tx, { ...decision, expectedStepRowVersion: 0 }),
    );
    if (!result.replayed) {
      this.logger.info(
        { projectId, stepId, actorUserId: principal.userId, outcome: parsed.data.outcome },
        'Workflow step decided',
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

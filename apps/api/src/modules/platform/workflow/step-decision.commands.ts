import { decisionAnswers } from './decision-answers.js';
import {
  decideWorkflowStepRoute,
  type DecisionSignature,
  stepDecisionRequestSchema,
  type StepDecisionResponse,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  DEFAULT_SIGNING_ACR,
  type DecisionSigning,
} from '../../signatures/services/decision-signing.js';
import type { CommittedSignature } from '../../signatures/services/commit.service.js';
import { decisionComment } from './decision-comment.js';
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
import type { StepDecisionRequest, StepDecisionService } from './step-decision.service.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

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
  /** The request itself: a signature asks its session how the person signed in. */
  readonly request: PrincipalRequest;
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

export interface StepDecisionCommandDependencies {
  readonly decisions: Pick<
    StepDecisionService,
    'assertMayDecide' | 'assertMaySign' | 'assertDraftsSeen' | 'decide'
  >;
  readonly engine: Pick<WorkflowEngineService, 'lockForDecision'>;
  readonly signing: DecisionSigning;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * The HTTP-facing command of a step decision (docs/api/conventions.md sections 4 to 6): headers and
 * body shape, then the idempotency claim or replay, then the version and the rules. The key row and
 * the decision commit in one transaction, in the party scope of the caller. A signed decision
 * writes its signature in that transaction too: the step-up check, the engine's locks, the
 * signature, the decision, and the signature's audit event last (RULINGS §25).
 */
export class StepDecisionCommands {
  constructor(private readonly dependencies: StepDecisionCommandDependencies) {}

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
    const { decisions, idempotency, logger, signing } = this.dependencies;
    const { outcome, comment, signature, reviewDrafts, resubmissionDueOn } = parsed.data;
    const answers = decisionAnswers(parsed.data);
    const terms = {
      ...(resubmissionDueOn === undefined ? {} : { resubmissionDueOn }),
      ...(answers === undefined ? {} : { answers }),
    };
    const decision = {
      principal,
      actor,
      projectId,
      stepId,
      outcome,
      comment,
      reviewDrafts,
      ...terms,
    };
    const expectedVersion = (): number => parseIfMatch(headers['if-match']);
    // Its own transaction, and a no-op once the tenant has a key: a replay signs nothing.
    if (signature !== undefined) await signing.prepare(principal.tenantId);
    const result = await idempotency.execute(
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
        const asked = { ...decision, expectedStepRowVersion: expectedVersion() };
        const committed =
          signature === undefined ? undefined : await this.sign(tx, request, asked, signature);
        const step = await decisions.decide(tx, {
          ...asked,
          signatureEventId: committed?.id,
        });
        if (committed !== undefined) await signing.recordAudit(tx, actor.userId, committed);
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
      (tx) => decisions.assertMayDecide(tx, { ...decision, expectedStepRowVersion: 0 }),
    );
    if (!result.replayed) {
      logger.info(
        {
          projectId,
          stepId,
          actorUserId: principal.userId,
          outcome,
          signed: signature !== undefined,
        },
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

  /** The signature of this decision, under the engine's locks and before the decision itself. */
  private async sign(
    tx: TenantTransaction,
    { principal, projectId, request }: StepDecisionCommandRequest,
    decision: StepDecisionRequest,
    signature: DecisionSignature,
  ): Promise<CommittedSignature> {
    const { decisions, engine, signing } = this.dependencies;
    const decidable = await decisions.assertMaySign(tx, decision);
    const { instanceId, definition, permission } = decidable;
    const minimumAcr = definition.signatureMinAcr ?? DEFAULT_SIGNING_ACR;
    const authentication = await signing.authenticate(request, minimumAcr);
    const { actor, stepId, outcome, comment } = decision;
    await engine.lockForDecision(tx, { instanceId, actor });
    await decisions.assertDraftsSeen(tx, decision, decidable);
    return signing.commit(
      tx,
      {
        projectId,
        signer: {
          tenantId: principal.tenantId,
          userId: actor.userId,
          organisationId: actor.organisationId,
          sidHash: authentication.sidHash,
        },
      },
      {
        stepId,
        permission,
        minimumAcr,
        signature,
        outcome,
        commentSha256: comment === undefined ? null : decisionComment(comment).sha256,
        resubmissionDueOn: decision.resubmissionDueOn,
        answers: decision.answers,
        address: request.ip,
      },
      authentication,
    );
  }
}

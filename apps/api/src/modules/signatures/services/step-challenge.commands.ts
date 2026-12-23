import {
  COMMENT_REQUIRED_OUTCOMES,
  signatureChallengeRequestSchema,
  type SignatureChallengeRequest,
  type SignatureChallengeResponse,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import { decisionComment } from '../../platform/workflow/decision-comment.js';
import { stepOutcomePermissions } from '../../platform/workflow/domain/definition.js';
import { WORKFLOW_RULES, WorkflowRuleError } from '../../platform/workflow/domain/errors.js';
import { actorOf } from '../../platform/workflow/step-decision.commands.js';
import type {
  DecidableStep,
  StepDecisionService,
} from '../../platform/workflow/step-decision.service.js';
import type { SignerDirectory } from '../ports.js';
import { countRecentChallenges } from '../signature-challenge.repository.js';
import { SignatureRefusedError } from '../signature.errors.js';
import type { ChallengeService } from './challenge.service.js';
import { DEFAULT_SIGNING_ACR, type DecisionSigning } from './decision-signing.js';
import { INTENTS_FOR } from './step-signature-verifier.js';

/** Creating challenges is a human-paced act (design 11.1). */
export const CHALLENGES_PER_MINUTE = 10;

export interface StepChallengeRequest {
  readonly principal: Principal;
  /** The scope of the caller's seat on the project, as the session built it. */
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: unknown;
  readonly request: PrincipalRequest;
}

export interface StepChallengeDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly decisions: Pick<StepDecisionService, 'assertMaySign'>;
  readonly challenges: Pick<ChallengeService, 'create'>;
  readonly signing: Pick<DecisionSigning, 'authenticate'>;
  readonly signers: SignerDirectory;
  readonly moneyGuard: Pick<MoneyGuard, 'check'>;
}

/**
 * Fixes what a person is about to sign on a step (design 3 and 11.1). Everything the decision would
 * be refused for that is known now is refused now, before the signer is asked to sign in again.
 */
export class StepChallengeCommands {
  constructor(private readonly dependencies: StepChallengeDependencies) {}

  async create(input: StepChallengeRequest): Promise<SignatureChallengeResponse> {
    const { principal, scope, projectId, headers, request } = input;
    const parsed = signatureChallengeRequestSchema.safeParse(input.body);
    if (!parsed.success) throw RequestValidationError.fromZod(parsed.error);
    const body = parsed.data;
    const actor = actorOf(principal, scope);
    const expectedVersion = parseIfMatch(headers['if-match']);
    return this.dependencies.database.withScope(scope, async (tx) => {
      const decidable = await this.dependencies.decisions.assertMaySign(tx, {
        principal,
        actor,
        projectId,
        stepId: body.stepId,
        outcome: body.outcome,
        expectedStepRowVersion: 0,
      });
      const comment = this.checked(body, decidable);
      const minimumAcr = decidable.definition.signatureMinAcr ?? DEFAULT_SIGNING_ACR;
      const authentication = await this.dependencies.signing.authenticate(request, minimumAcr);
      if ((await countRecentChallenges(tx, actor.userId)) >= CHALLENGES_PER_MINUTE) {
        throw new SignatureRefusedError(
          'rateLimited',
          'Too many signing requests. Try again in a minute.',
        );
      }
      const signer = {
        tenantId: principal.tenantId,
        userId: actor.userId,
        organisationId: actor.organisationId,
        sidHash: authentication.sidHash,
      };
      const challenge = await this.dependencies.challenges.create(
        tx,
        { projectId, signer },
        {
          recordType: body.recordType,
          recordId: body.recordId,
          stepId: body.stepId,
          intentCode: body.intentCode,
          expectedVersion,
          outcome: body.outcome,
          commentSha256: comment?.sha256 ?? null,
        },
      );
      const { name, roleKey } = await this.dependencies.signers.describe(tx, {
        ...signer,
        projectId,
        identity: authentication.identity,
        permission: decidable.permission,
      });
      return {
        challengeId: challenge.challengeId,
        ref: challenge.ref,
        subjectSha256: challenge.subjectSha256,
        intent: {
          code: body.intentCode,
          version: challenge.intent.version,
          textEn: challenge.intent.textEn,
          textAr: challenge.intent.textAr,
        },
        outcome: body.outcome,
        comment: comment?.text ?? null,
        revisionNo: challenge.shown?.revisionNo ?? null,
        files: challenge.attachments.map((file) => ({
          ...file,
          fileName: challenge.shown?.fileNames.get(file.documentVersionId) ?? null,
        })),
        signer: { nameEn: name.nameEn, nameAr: name.nameAr, roleKey },
        expiresAt: challenge.expiresAt.toISOString(),
      };
    });
  }

  /** The step is open, takes this outcome and this intent, and the comment can be stored. */
  private checked(
    body: SignatureChallengeRequest,
    { step, record, definition }: DecidableStep,
  ): ReturnType<typeof decisionComment> | undefined {
    if (record.type !== body.recordType || record.id !== body.recordId) {
      throw new SignatureRefusedError('referenceInvalid', 'This step is not of that record.');
    }
    if (step.status !== 'open') {
      throw new WorkflowRuleError(WORKFLOW_RULES.stepNotOpen, 'The step is not open.', {
        status: step.status,
      });
    }
    if (!stepOutcomePermissions(definition).has(body.outcome)) {
      throw new WorkflowRuleError(
        WORKFLOW_RULES.outcomeNotAllowed,
        'This outcome is not allowed on this step.',
        { outcome: body.outcome },
      );
    }
    if (!INTENTS_FOR[body.outcome].includes(body.intentCode)) {
      throw new SignatureRefusedError('referenceInvalid', 'This intent does not fit the outcome.');
    }
    if (body.comment === undefined) {
      if (COMMENT_REQUIRED_OUTCOMES.includes(body.outcome)) {
        throw new WorkflowRuleError(
          WORKFLOW_RULES.commentRequired,
          'This outcome needs a comment.',
          { outcome: body.outcome },
        );
      }
      return undefined;
    }
    const comment = decisionComment(body.comment);
    this.dependencies.moneyGuard.check('comment', comment.text);
    return comment;
  }
}

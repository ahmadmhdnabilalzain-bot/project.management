import {
  signatureChallengeRequestSchema,
  type SignatureChallengeRequest,
  type SignatureChallengeResponse,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { decisionComment } from '../../platform/workflow/decision-comment.js';
import { actorOf } from '../../platform/workflow/step-decision.commands.js';
import type {
  DecidableStep,
  StepDecisionService,
} from '../../platform/workflow/step-decision.service.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import type { SignerDirectory } from '../ports.js';
import { recentChallenges } from '../signature-challenge.repository.js';
import { SignatureRefusedError, SigningRateLimitedError } from '../signature.errors.js';
import type { ChallengeService } from './challenge.service.js';
import { DEFAULT_SIGNING_ACR, type DecisionSigning } from './decision-signing.js';
import { INTENTS_FOR } from './step-signature-verifier.js';
import { decisionAnswers } from '../../platform/workflow/decision-answers.js';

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
  readonly engine: Pick<WorkflowEngineService, 'assertDecidable'>;
  readonly challenges: Pick<ChallengeService, 'create'>;
  readonly signing: Pick<DecisionSigning, 'authenticate'>;
  readonly signers: SignerDirectory;
  /** Its clock is the one the limit's audit events were written by. */
  readonly audit: Pick<AuditWriter, 'now'>;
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
      // Every rule the decision itself applies, asked of the engine before anyone signs in again.
      await this.dependencies.engine.assertDecidable(tx, {
        instanceId: decidable.instanceId,
        actor,
        stepId: body.stepId,
        outcome: body.outcome,
        comment: comment?.text,
      });
      const minimumAcr = decidable.definition.signatureMinAcr ?? DEFAULT_SIGNING_ACR;
      const authentication = await this.dependencies.signing.authenticate(request, minimumAcr);
      const recent = await recentChallenges(tx, actor.userId, () => this.dependencies.audit.now());
      if (recent.made >= CHALLENGES_PER_MINUTE) {
        throw new SigningRateLimitedError(recent.oldestLeavesInSeconds);
      }
      const answers = decisionAnswers(body);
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
          resubmissionDueOn: body.resubmissionDueOn,
          answers,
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
        resubmissionDueOn: body.resubmissionDueOn ?? null,
        ...(answers === undefined
          ? {}
          : { clauseReasons: [...answers.clauseReasons], acceptEqual: answers.acceptEqual }),
        revisionNo: challenge.shown?.revisionNo ?? null,
        title: challenge.shown?.title ?? null,
        files: challenge.attachments.map((file) => ({
          ...file,
          fileName: challenge.shown?.fileNames.get(file.documentVersionId) ?? null,
        })),
        signer: { nameEn: name.nameEn, nameAr: name.nameAr, roleKey },
        expiresAt: challenge.expiresAt.toISOString(),
      };
    });
  }

  /** The step is of the record named, and the intent fits the outcome. */
  private checked(
    body: SignatureChallengeRequest,
    { record }: DecidableStep,
  ): ReturnType<typeof decisionComment> | undefined {
    if (record.type !== body.recordType || record.id !== body.recordId) {
      throw new SignatureRefusedError('referenceInvalid', 'This step is not of that record.');
    }
    if (!INTENTS_FOR[body.outcome].includes(body.intentCode)) {
      throw new SignatureRefusedError('referenceInvalid', 'This intent does not fit the outcome.');
    }
    return body.comment === undefined ? undefined : decisionComment(body.comment);
  }
}

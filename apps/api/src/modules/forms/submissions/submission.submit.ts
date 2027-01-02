import type {
  FormSignatureChallengeResponse,
  FormSubmissionDetail,
  SubmitFormRequest,
} from '@pm/contracts';
import type { FormDefinition } from '@pm/forms';
import type { Permission } from '@pm/policy';
import { sha256Hex, canonicalBytes } from '@pm/signature-core';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import type { Database } from '../../../platform/database/database.js';
import { formSubmissionRevisions } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { AcrLevel } from '../../../platform/authz/step-up.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { SignerDirectory } from '../../signatures/ports.js';
import type { ChallengeService } from '../../signatures/services/challenge.service.js';
import type { CommittedSignature } from '../../signatures/services/commit.service.js';
import { type DecisionSigning } from '../../signatures/services/decision-signing.js';
import { CHALLENGES_PER_MINUTE } from '../../signatures/services/step-challenge.commands.js';
import { recentChallenges } from '../../signatures/signature-challenge.repository.js';
import { SigningRateLimitedError } from '../../signatures/signature.errors.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { mayAt, maySign } from './submission.access.js';
import { asksForPlace, signatureFields } from './submission.answers.js';
import type { CheckedContent, SubmissionContent } from './submission.content.js';
import { badReference, locked, notAllowed, signatureNeeded } from './submission.errors.js';
import type { SubmissionListRow } from './submission.repository.js';
import type { SubmissionContext, SubmissionService } from './submission.service.js';
import { signableSubmission } from './submission.signable.js';
import { shareSubmitted } from './submission.sharing.js';
import { assertTakesAnswers } from './submission.version.js';

/**
 * A filled-in form is neither money nor a taking-over, so its signature asks for the password again
 * (design digital-signatures-basic §4.4, RULINGS §32). The identity provider offers no second factor.
 */
const FORM_SIGNING_ACR: AcrLevel = 'pm-password';

export interface SubmitDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly submissions: SubmissionService;
  readonly content: SubmissionContent;
  readonly challenges: Pick<ChallengeService, 'create'>;
  readonly signing: Pick<DecisionSigning, 'prepare' | 'authenticate' | 'commit' | 'recordAudit'>;
  readonly signers: SignerDirectory;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly audit: Pick<AuditWriter, 'now'>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

/** The request as the server saw it: who signed in, and from which address. */
export type SigningRequest = PrincipalRequest & { readonly ip: string };

/** Submitting a draft, and signing it in the same transaction where the form asks. */
export class SubmissionSubmitService {
  constructor(private readonly dependencies: SubmitDependencies) {}

  /** Fixes what the person is about to sign, before they are asked to sign in again. */
  async challenge(
    context: SubmissionContext,
    id: string,
    expectedRowVersion: number,
    request: SigningRequest,
  ): Promise<FormSignatureChallengeResponse> {
    const { database, submissions, content, challenges, signing, signers, audit, clock } =
      this.dependencies;
    const { principal, projectId, scope } = context;
    return database.withScope(scope, async (tx) => {
      const row = await this.submittable(tx, context, id, expectedRowVersion);
      const permission = this.signerPermission(context, row);
      if (permission === null) throw badReference('signature');
      const answered = row.draftValues ?? {};
      this.placed(context, row, await content.check(tx, row, answered, 'lock', clock.now()));
      // Everything the submission would be refused for is refused now.
      await signableSubmission(tx, content, row, clock.now());
      const authentication = await signing.authenticate(request, FORM_SIGNING_ACR);
      const recent = await recentChallenges(tx, principal.userId, () => audit.now());
      if (recent.made >= CHALLENGES_PER_MINUTE) {
        throw new SigningRateLimitedError(recent.oldestLeavesInSeconds);
      }
      const signer = {
        tenantId: principal.tenantId,
        userId: principal.userId,
        organisationId: principal.orgId,
        sidHash: authentication.sidHash,
      };
      const challenge = await challenges.create(
        tx,
        { projectId, signer },
        {
          recordType: FORM_SUBMISSION_RECORD_TYPE,
          recordId: id,
          stepId: null,
          intentCode: 'certify',
          expectedVersion: row.rowVersion,
          outcome: null,
          commentSha256: null,
        },
      );
      const { name, roleKey } = await signers.describe(tx, {
        ...signer,
        projectId,
        identity: authentication.identity,
        permission,
      });
      await submissions.visible(tx, context, id);
      return {
        challengeId: challenge.challengeId,
        ref: challenge.ref,
        subjectSha256: challenge.subjectSha256,
        intent: {
          code: 'certify',
          version: challenge.intent.version,
          textEn: challenge.intent.textEn,
          textAr: challenge.intent.textAr,
        },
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

  /** Call before the transaction of a submission that carries a signature. */
  async prepare({ principal }: SubmissionContext, { signature }: SubmitFormRequest) {
    if (signature !== undefined) await this.dependencies.signing.prepare(principal.tenantId);
  }

  /** Runs inside the idempotency transaction of the caller. */
  async submitIn(
    tx: TenantTransaction,
    context: SubmissionContext,
    id: string,
    expectedRowVersion: number,
    input: SubmitFormRequest,
    request: SigningRequest,
  ): Promise<FormSubmissionDetail> {
    const { submissions, content, signing, clock, logger } = this.dependencies;
    const { principal, projectId } = context;
    const before = await this.submittable(tx, context, id, expectedRowVersion);
    const at = clock.now();
    const checked = await content.check(tx, before, before.draftValues ?? {}, 'lock', at);
    this.placed(context, before, checked);
    const permission = this.signerPermission(context, before);
    const signature = await this.sign(tx, context, id, permission, input, request);
    const revisionNo = before.revisionNo + 1;
    // The revision first: a submitted form is never without what was submitted.
    await tx.insert(formSubmissionRevisions).values({
      tenantId: principal.tenantId,
      projectId,
      submissionId: id,
      revisionNo,
      values: checked.values,
      sha256: sha256Hex(canonicalBytes(checked.values)),
      correctionReason: before.correctionReason,
      submittedAt: at,
      submittedBy: principal.userId,
      orgId: principal.orgId,
      signatureEventId: signature?.id ?? null,
      ref: before.ref,
      definitionId: before.definitionId,
      versionId: before.versionId,
      locationNodeId: checked.locationNodeId,
      submissionCreatedAt: before.createdAt,
    });
    await submissions.write(tx, principal, id, {
      status: 'submitted',
      revisionNo,
      draftValues: null,
      correctionReason: null,
      locationNodeId: checked.locationNodeId,
      submittedAt: at,
    });
    const after = await submissions.visible(tx, context, id);
    await shareSubmitted(tx, this.dependencies.grants, principal, after);
    await submissions.record(tx, principal, 'form_submission.submit', before, after);
    logger.info({ projectId, submissionId: id, revisionNo }, 'Form submitted');
    const detail = await submissions.detail(tx, principal, after);
    // Last, after every other lock of the transaction (RULINGS §25).
    if (signature !== null) await signing.recordAudit(tx, principal.userId, signature);
    return detail;
  }

  /** A person limited to places submits only a form that names one of theirs. */
  private placed(
    { principal, projectId }: SubmissionContext,
    row: SubmissionListRow,
    { placePaths }: CheckedContent,
  ): void {
    const due = { ...row, placeDue: asksForPlace(row.document as FormDefinition) };
    if (!mayAt(principal, 'form_submission:submit', projectId, due, placePaths)) throw notAllowed();
  }

  private async submittable(
    tx: TenantTransaction,
    context: SubmissionContext,
    id: string,
    expectedRowVersion: number,
  ): Promise<SubmissionListRow> {
    const row = await this.dependencies.submissions.locked(
      tx,
      context,
      id,
      'form_submission:submit',
      expectedRowVersion,
    );
    if (row.status !== 'draft') throw locked();
    assertTakesAnswers(row, this.dependencies.clock.now());
    return row;
  }

  /** The permission the signature field asks for, if the caller has it; null without a field. */
  private signerPermission(
    { principal, projectId }: SubmissionContext,
    row: SubmissionListRow,
  ): Permission | null {
    const [field] = signatureFields(row.document as FormDefinition);
    if (field === undefined) return null;
    const permission = field.signerPermission as Permission;
    if (!maySign(principal, permission, projectId, row, field.signerParty)) throw notAllowed();
    return permission;
  }

  private async sign(
    tx: TenantTransaction,
    context: SubmissionContext,
    id: string,
    permission: Permission | null,
    { signature }: SubmitFormRequest,
    request: SigningRequest,
  ): Promise<CommittedSignature | null> {
    const { principal, projectId } = context;
    if (permission === null) {
      if (signature !== undefined) throw badReference('signature');
      return null;
    }
    if (signature === undefined) throw signatureNeeded();
    const authentication = await this.dependencies.signing.authenticate(request, FORM_SIGNING_ACR);
    return this.dependencies.signing.commit(
      tx,
      {
        projectId,
        signer: {
          tenantId: principal.tenantId,
          userId: principal.userId,
          organisationId: principal.orgId,
          sidHash: authentication.sidHash,
        },
      },
      {
        stepId: null,
        // A challenge asked for another form is refused before that form is read.
        record: { recordType: FORM_SUBMISSION_RECORD_TYPE, recordId: id },
        permission,
        minimumAcr: FORM_SIGNING_ACR,
        signature,
        address: request.ip,
        outcome: null,
        commentSha256: null,
      },
      authentication,
    );
  }
}

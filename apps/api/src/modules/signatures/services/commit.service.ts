import type { Permission } from '@pm/policy';
import { findIntentText, type SealKeyPort } from '@pm/signature-core';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type AcrLevel, StepUpRequiredError } from '../../../platform/authz/step-up.js';
import type { ColumnEncryption } from '../../../platform/crypto/column-encryption.js';
import type { PersonDataKeys } from '../../../platform/crypto/person-data-keys.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordClass } from '../evidence-tables.js';
import { checkCommit, type CommitRefusal, FRESHNESS_SECONDS } from '../domain/commit-checks.js';
import type { Authentication, DecisionToSign, SignableRecord, SignerDirectory } from '../ports.js';
import {
  type ChallengeRow,
  databaseNow,
  hasSignedStep,
  insertSignature,
  latestSignatureOf,
  lockChallenge,
  signInIsAudited,
  type SignatureRows,
} from '../signature-commit.repository.js';
import { NoActiveSealKeyError, type SignatureKeys } from '../signature-keys.js';
import { SignatureRefusedError } from '../signature.errors.js';
import type { SigningScope } from './challenge.service.js';
import { buildSignatureRows, type SigningClient } from './evidence.js';
import type { SignableRecords } from './signable-records.js';

/** What the database refuses when another signature of the record got there first. */
const CHAIN_CONFLICTS = new Set([
  'signature_time_not_later',
  'grt_signature_event_chain_uq',
  'signature_event_chain_uq',
]);

export interface CommitRequest extends DecisionToSign {
  readonly challengeId: string;
  /** The step being decided, which the challenge must be for; null outside a step. */
  readonly stepId: string | null;
  /**
   * The record being acted on: a challenge for another one is refused before it is read. A step
   * fixes its own record; outside one nothing else ties the challenge to the act, so a route
   * always gives it (`DecisionSigning` demands it by type).
   */
  readonly record?: { readonly recordType: string; readonly recordId: string };
  /** The permission the signer acts with, which picks the role the statement names. */
  readonly permission: Permission;
  readonly localeShown: 'en' | 'ar';
  readonly mark: { readonly kind: 'drawn' | 'typed' | 'none'; readonly sha256: string | null };
  /** The level the act needs; `authentication` must reach it. */
  readonly minimumAcr: AcrLevel;
  readonly client: SigningClient;
}

export interface CommittedSignature {
  readonly id: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly challengeId: string;
  readonly evidenceSha256: string;
  readonly signedAt: Date;
}

export interface CommitDependencies {
  readonly records: SignableRecords;
  readonly signers: SignerDirectory;
  readonly sealKeys: Pick<SignatureKeys, 'lockActive'>;
  readonly sealer: SealKeyPort;
  readonly personKeys: Pick<PersonDataKeys, 'forSubject'>;
  readonly columns: Pick<ColumnEncryption, 'encrypt'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'info'>;
  /** The database clock unless given. */
  readonly clock?: (tx: TenantTransaction) => Promise<Date>;
}

/**
 * Turns a challenge into a signature (design 4.4 and 10). Run it in the signer's scope: everything
 * it writes commits or rolls back together. The audit event is a second call, `recordAudit`, so that
 * the tenant's audit lock is taken after every other lock of the transaction (RULINGS §25).
 */
export class CommitService {
  constructor(private readonly dependencies: CommitDependencies) {}

  /** `authentication` is what `StepUpCheck.require` returned for this request. */
  async commit(
    tx: TenantTransaction,
    scope: SigningScope,
    request: CommitRequest,
    authentication: Authentication,
  ): Promise<CommittedSignature> {
    const { challenge, record, recordClass, now } = await this.check(
      tx,
      scope,
      request,
      authentication,
    );
    const intent = findIntentText(challenge.intentCode, challenge.intentVersion);
    if (intent === undefined) throw new Error('The challenge names an intent nobody registered.');

    const previous = await latestSignatureOf(tx, record);
    // The chain is ordered by time: a signature in the same instant is moved past the one before.
    const signedAt = new Date(Math.max(now.getTime(), (previous?.signedAt.getTime() ?? 0) + 1));
    const sealKid = await this.activeKid(tx);
    const dataKey = await this.dependencies.personKeys.forSubject(tx, scope.signer.userId);
    let rows: SignatureRows;
    try {
      rows = await buildSignatureRows(
        tx,
        {
          ...scope,
          signerDescription: await this.dependencies.signers.describe(tx, {
            ...scope.signer,
            projectId: scope.projectId,
            identity: authentication.identity,
            permission: request.permission,
          }),
          record,
          recordClass,
          intent,
          localeShown: request.localeShown,
          mark: request.mark,
          authentication,
          client: request.client,
          signedAt,
          previousEvidenceSha256: previous?.evidenceSha256 ?? null,
          sealKid,
          challengeId: challenge.id,
        },
        { sealer: this.dependencies.sealer, columns: this.dependencies.columns, dataKey },
      );
    } finally {
      dataKey.keyMaterial.fill(0);
    }
    await this.write(tx, recordClass, rows);
    const { id, evidenceSha256 } = rows.event;
    const { recordType, recordId } = record;
    return { id, evidenceSha256, signedAt, recordType, recordId, challengeId: challenge.id };
  }

  /** The `signature.created` audit event of a signature this transaction wrote. Call it last. */
  async recordAudit(
    tx: TenantTransaction,
    userId: string,
    signature: CommittedSignature,
  ): Promise<void> {
    const { id, evidenceSha256, challengeId, recordType, recordId } = signature;
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'signature.created',
      recordType,
      recordId,
      // The anchor the verifier asks for (design 5.4, step 8).
      after: { signatureId: id, evidenceSha256, challengeId },
    });
    this.dependencies.logger.info({ signatureId: id, recordType, recordId }, 'Signature committed');
  }

  private async check(
    tx: TenantTransaction,
    scope: SigningScope,
    request: CommitRequest,
    authentication: Authentication,
  ): Promise<{
    challenge: ChallengeRow;
    record: SignableRecord;
    recordClass: RecordClass;
    now: Date;
  }> {
    const challenge = await lockChallenge(tx, request.challengeId);
    const stepId = (challenge?.context as { stepId: string | null } | undefined)?.stepId;
    // Before the record is loaded and locked: a challenge for another step would lock another
    // record after the engine's lock of this one.
    if (
      challenge?.projectId !== scope.projectId ||
      stepId !== request.stepId ||
      !isFor(challenge, request.record)
    ) {
      throw refused('NOT_FOUND', request.minimumAcr);
    }
    const port = this.dependencies.records.find(challenge.recordType);
    const found = await port?.load(tx, {
      recordId: challenge.recordId,
      stepId,
      outcome: request.outcome,
      commentSha256: request.commentSha256,
      resubmissionDueOn: request.resubmissionDueOn,
      forUpdate: true,
    });
    const record = found?.projectId === scope.projectId ? found : undefined;
    const now = await (this.dependencies.clock ?? databaseNow)(tx);
    const refusal = checkCommit({
      challenge: {
        ...challenge,
        intentCode: challenge.intentCode as SignableRecord['intents'][number],
      },
      signer: scope.signer,
      record,
      authentication,
      minimumAcr: request.minimumAcr,
      now,
    });
    if (refusal !== null || port === undefined || record === undefined) {
      throw refused(refusal ?? 'NOT_FOUND', request.minimumAcr);
    }
    if (!(await signInIsAudited(tx, authentication.eventId, scope.signer.userId))) {
      throw refused('STEP_UP_REQUIRED', request.minimumAcr);
    }
    if (await hasSignedStep(tx, record, scope.signer.userId, record.context)) {
      throw new SignatureRefusedError('referenceInvalid', 'You have signed this step already.');
    }
    return { challenge, record, recordClass: port.recordClass, now };
  }

  private async activeKid(tx: TenantTransaction): Promise<string> {
    try {
      return (await this.dependencies.sealKeys.lockActive(tx)).kid;
    } catch (error) {
      if (!(error instanceof NoActiveSealKeyError)) throw error;
      throw new SignatureRefusedError('keyUnavailable', 'There is no key to seal with.', {
        cause: error,
      });
    }
  }

  private async write(
    tx: TenantTransaction,
    recordClass: RecordClass,
    rows: SignatureRows,
  ): Promise<void> {
    try {
      await insertSignature(tx, recordClass, rows);
    } catch (error) {
      const constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
      if (constraint === 'signature_challenge_expired') {
        // It ran out between the check and the write, while the seal was made.
        throw new SignatureRefusedError('challengeExpired', 'The signing request expired.', {
          cause: error,
        });
      }
      if (constraint === undefined || !CHAIN_CONFLICTS.has(constraint)) throw error;
      throw new SignatureRefusedError(
        'staleVersion',
        'The record was signed while you were signing. Read it again.',
        { cause: error },
      );
    }
  }
}

const isFor = (challenge: ChallengeRow, record: CommitRequest['record']): boolean =>
  record === undefined ||
  (challenge.recordType === record.recordType && challenge.recordId === record.recordId);

function refused(refusal: CommitRefusal, minimumAcr: AcrLevel): Error {
  switch (refusal) {
    case 'STEP_UP_REQUIRED':
      return new StepUpRequiredError({ minAcr: minimumAcr, maxAgeSeconds: FRESHNESS_SECONDS });
    case 'NOT_FOUND':
      return new SignatureRefusedError('notFound', 'There is no such signing request.');
    case 'STALE_VERSION':
      return new SignatureRefusedError('staleVersion', 'The record changed since you opened it.');
    case 'SIGNATURE_CHALLENGE_USED':
      return new SignatureRefusedError('challengeUsed', 'This signing request was already used.');
    case 'SIGNATURE_CHALLENGE_EXPIRED':
      return new SignatureRefusedError('challengeExpired', 'The signing request expired.');
    case 'SIGNATURE_SUBJECT_NOT_VISIBLE':
      return new SignatureRefusedError(
        'subjectNotVisible',
        'Part of this record is hidden from you, so you cannot sign it.',
      );
  }
}

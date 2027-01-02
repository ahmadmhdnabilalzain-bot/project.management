import { randomUUID } from 'node:crypto';
import { type IntentCode, type IntentText, latestIntentText } from '@pm/signature-core';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordClass } from '../evidence-tables.js';
import { type Signer, subjectDigest } from '../domain/commit-checks.js';
import { assertCanBeSigned } from '../domain/signable-record-limits.js';
import type { DecisionToSign, SignableRecord } from '../ports.js';
import { insertChallenge } from '../signature-challenge.repository.js';
import { hasSignedStep } from '../signature-commit.repository.js';
import { SignatureRefusedError } from '../signature.errors.js';
import type { SignableRecords } from './signable-records.js';

/** A challenge is used within five minutes or not at all (design 4.4). */
export const CHALLENGE_TTL_SECONDS = 300;

export interface SigningScope {
  readonly projectId: string;
  /** From the session and its seat, never from a request body. */
  readonly signer: Signer;
}

export interface ChallengeRequest extends DecisionToSign {
  readonly recordType: string;
  readonly recordId: string;
  readonly stepId: string | null;
  readonly intentCode: IntentCode;
  /** The row version the signer was looking at (`If-Match`). */
  readonly expectedVersion: number;
}

export interface IssuedChallenge {
  readonly challengeId: string;
  readonly ref: string;
  readonly subjectSha256: string;
  readonly intent: IntentText;
  readonly attachments: SignableRecord['attachments'];
  readonly shown: SignableRecord['shown'];
  readonly expiresAt: Date;
}

export interface ChallengeServiceDependencies {
  readonly records: SignableRecords;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/** Fixes what a person is about to sign, before they are asked to authenticate again. */
export class ChallengeService {
  constructor(private readonly dependencies: ChallengeServiceDependencies) {}

  async create(
    tx: TenantTransaction,
    scope: SigningScope,
    request: ChallengeRequest,
  ): Promise<IssuedChallenge> {
    const { projectId, signer } = scope;
    const { record, recordClass } = await this.signable(tx, scope, request);
    assertCanBeSigned(record);
    const intent = latestIntentText(request.intentCode);

    const challengeId = randomUUID();
    const subjectSha256 = subjectDigest(record, intent.code);
    const expiresAt = await insertChallenge(
      tx,
      recordClass,
      {
        id: challengeId,
        tenantId: signer.tenantId,
        projectId,
        recordType: record.recordType,
        recordId: record.recordId,
        userId: signer.userId,
        organisationId: signer.organisationId,
        sidHash: signer.sidHash,
        expectedVersion: record.rowVersion,
        subjectSha256,
        context: record.context,
        intentCode: intent.code,
        intentVersion: intent.version,
      },
      CHALLENGE_TTL_SECONDS,
    );
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: signer.userId,
      action: 'signature.challenge_created',
      recordType: record.recordType,
      recordId: record.recordId,
      after: { challengeId, subjectSha256 },
    });
    this.dependencies.logger.info(
      { challengeId, recordType: record.recordType, recordId: record.recordId },
      'Signature challenge created',
    );
    const { ref, attachments, shown } = record;
    return { challengeId, ref, subjectSha256, intent, attachments, shown, expiresAt };
  }

  private async signable(
    tx: TenantTransaction,
    scope: SigningScope,
    request: ChallengeRequest,
  ): Promise<{ record: SignableRecord; recordClass: RecordClass }> {
    const port = this.dependencies.records.find(request.recordType);
    const record = await port?.load(tx, {
      recordId: request.recordId,
      stepId: request.stepId,
      outcome: request.outcome,
      commentSha256: request.commentSha256,
      resubmissionDueOn: request.resubmissionDueOn,
      forUpdate: false,
    });
    // One answer for a record that does not exist and one the caller may not see.
    if (port === undefined || record?.projectId !== scope.projectId) {
      throw new SignatureRefusedError('referenceInvalid', 'There is no such record to sign.');
    }
    if (!record.fullyVisible) {
      throw new SignatureRefusedError(
        'subjectNotVisible',
        'Part of this record is hidden from you, so you cannot sign it.',
      );
    }
    if (record.rowVersion !== request.expectedVersion) {
      throw new SignatureRefusedError('staleVersion', 'The record changed since you opened it.');
    }
    if (record.unready !== undefined) throw record.unready;
    if (!record.intents.includes(request.intentCode)) {
      throw new SignatureRefusedError(
        'referenceInvalid',
        'This record does not accept that signature now.',
      );
    }
    if (await hasSignedStep(tx, record, scope.signer.userId, record.context)) {
      throw new SignatureRefusedError('referenceInvalid', 'You have signed this step already.');
    }
    return { record, recordClass: port.recordClass };
  }
}

import type { AcrLevel } from '../../../platform/authz/step-up.js';
import { findAnchor, type AnchorFound } from '../../../platform/audit/anchor-lookup.js';
import type { PersonDataKeys } from '../../../platform/crypto/person-data-keys.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { VerificationResult } from '@pm/signature-core';
import { statedStepOf } from '../domain/stated-step.js';
import { type StoredSignature, verifyStored } from '../domain/verify-stored.js';
import { columnKeyFrom } from '../signature-verify.repository.js';
import type { SignableRecords } from './signable-records.js';

export interface RecordedVerificationDependencies {
  readonly records: SignableRecords;
  readonly personKeys: PersonDataKeys;
  readonly logger: { warn(fields: Record<string, unknown>, message: string): void };
}

/** Whether the audit chain holds the event that recorded this signature. */
export function anchorOf(tx: TenantTransaction, { event }: StoredSignature): Promise<AnchorFound> {
  return findAnchor(tx, {
    action: 'signature.created',
    recordType: event.recordType,
    recordId: event.recordId,
    after: {
      signatureId: event.id,
      evidenceSha256: event.evidenceSha256,
      challengeId: event.challengeId,
    },
  });
}

/**
 * One stored signature against everything the platform still holds of it: seal, chain, columns,
 * the signed files and the audit event. A verdict other than `valid` is logged with its codes.
 */
export async function verifyRecorded(
  tx: TenantTransaction,
  { records, personKeys, logger }: RecordedVerificationDependencies,
  stored: StoredSignature,
  asked: { readonly organisationId: string; readonly minimumAcr: AcrLevel },
): Promise<VerificationResult> {
  const { event } = stored;
  const stepId = statedStepOf(event.statement)?.stepId;
  // A damaged statement names no step, so no files can be set against it.
  const files =
    stepId === undefined
      ? undefined
      : await records
          .find(event.recordType)
          ?.storedFiles?.(tx, { recordId: event.recordId, stepId });
  const result = await verifyStored(stored, {
    organisationId: asked.organisationId,
    columnKey: columnKeyFrom(personKeys, tx),
    requirement: { levelMin: 'basic', acrMin: asked.minimumAcr },
    attachments:
      files === undefined
        ? { status: 'unavailable', reason: 'the signed files cannot be read' }
        : { status: 'ok', value: files },
    anchor: { status: 'ok', value: await anchorOf(tx, stored) },
    // No rendition is made from a signature yet.
    rendition: { status: 'ok', value: null },
    verifiedAt: new Date().toISOString(),
  });
  if (result.verdict !== 'valid') {
    logger.warn(
      {
        signatureId: event.id,
        recordType: event.recordType,
        recordId: event.recordId,
        verdict: result.verdict,
        findings: result.findings.map((finding) => finding.code),
      },
      'A stored signature did not verify as valid',
    );
  }
  return result;
}

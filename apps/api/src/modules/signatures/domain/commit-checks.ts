import { acrRank, canonicalBytes, type IntentCode, sha256Hex } from '@pm/signature-core';
import type { Authentication, SignableRecord } from '../ports.js';

/** The rules between a challenge and its signature (design sections 4.4 and 11.1). No I/O. */

/** How old an authentication may be when a signature is committed (design 4.4). */
export const FRESHNESS_SECONDS = 300;

/** How far ahead of the database clock the sign-in clock may be. */
export const CLOCK_SKEW_SECONDS = 60;

/** Who is asking, as the session and its seat say. Nothing here comes from a request body. */
export interface Signer {
  readonly tenantId: string;
  readonly userId: string;
  readonly organisationId: string;
  readonly sidHash: string;
}

export interface Challenge extends Signer {
  readonly subjectSha256: string;
  readonly intentCode: IntentCode;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

export interface CommitFacts {
  readonly challenge: Challenge;
  readonly signer: Signer;
  /** The record as it is now, for the signer's company. */
  readonly record: SignableRecord | undefined;
  /** What `StepUpPort.require` returned for this request. */
  readonly authentication: Authentication;
  readonly minimumAcr: 'pm-password' | 'pm-mfa';
  /** The database clock. */
  readonly now: Date;
}

export type CommitRefusal =
  | 'NOT_FOUND'
  | 'STALE_VERSION'
  | 'STEP_UP_REQUIRED'
  | 'SIGNATURE_CHALLENGE_USED'
  | 'SIGNATURE_CHALLENGE_EXPIRED'
  | 'SIGNATURE_SUBJECT_NOT_VISIBLE';

/** Everything the signer is shown: any change between the two calls changes it. */
export function subjectDigest(record: SignableRecord, intentCode: IntentCode): string {
  const files = record.attachments
    .map((file) => `${file.documentVersionId} ${file.role} ${file.sha256}`)
    .sort();
  return sha256Hex(
    canonicalBytes({
      recordType: record.recordType,
      recordId: record.recordId,
      ref: record.ref,
      projectId: record.projectId,
      rowVersion: record.rowVersion,
      snapshotSchemaVersion: record.snapshotSchemaVersion,
      snapshotSha256: sha256Hex(record.snapshot),
      files,
      context: record.context,
      intentCode,
    }),
  );
}

function isFresh({ authentication, signer, minimumAcr, now }: CommitFacts): boolean {
  const age = now.getTime() - authentication.authTime.getTime();
  return (
    // The step-up of this session, not of another one the same person holds.
    authentication.sidHash === signer.sidHash &&
    age <= FRESHNESS_SECONDS * 1000 &&
    age >= -CLOCK_SKEW_SECONDS * 1000 &&
    acrRank(authentication.acr) >= acrRank(minimumAcr)
  );
}

/** Why the signature must be refused, or null. */
export function checkCommit(facts: CommitFacts): CommitRefusal | null {
  const { challenge, signer, record, now } = facts;
  // Somebody else's challenge does not exist for this caller.
  if (
    challenge.tenantId !== signer.tenantId ||
    challenge.userId !== signer.userId ||
    challenge.organisationId !== signer.organisationId ||
    challenge.sidHash !== signer.sidHash ||
    record === undefined
  ) {
    return 'NOT_FOUND';
  }
  if (challenge.consumedAt !== null) return 'SIGNATURE_CHALLENGE_USED';
  if (now >= challenge.expiresAt) return 'SIGNATURE_CHALLENGE_EXPIRED';
  if (!record.fullyVisible) return 'SIGNATURE_SUBJECT_NOT_VISIBLE';
  if (
    !record.intents.includes(challenge.intentCode) ||
    subjectDigest(record, challenge.intentCode) !== challenge.subjectSha256
  ) {
    return 'STALE_VERSION';
  }
  return isFresh(facts) ? null : 'STEP_UP_REQUIRED';
}

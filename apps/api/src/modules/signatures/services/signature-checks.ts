import type { AcrLevel } from '../../../platform/authz/step-up.js';
import type {
  SignatureEvidenceBundle,
  SignatureFileCheck,
  SignatureFileMatch,
  SignatureFileRelation,
  SignatureVerification,
} from '@pm/contracts';
import { decide, type Principal } from '@pm/policy';
import { buildBundle } from '@pm/signature-core';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { forbidden, notFound } from '../../../platform/authz/authz-errors.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { statedStepOf, statesFile } from '../domain/stated-step.js';
import type { StoredSignature } from '../domain/verify-stored.js';
import type { SignatureReading } from '../ports.js';
import { recentActions } from '../recent-actions.repository.js';
import { signaturesCovering, signaturesOnRecord } from '../signature-read.repository.js';
import { loadStoredSignature } from '../signature-verify.repository.js';
import { SignatureRefusedError, SigningRateLimitedError } from '../signature.errors.js';
import {
  anchorOf,
  type RecordedVerificationDependencies,
  verifyRecorded,
} from './verify-recorded.js';

/** Verification is a person looking, not a feed (design 11.1). */
export const CHECKS_PER_MINUTE = 30;
/** A file that more signatures cover than this is listed in part, and said to be. */
export const MAX_FILE_MATCHES = 50;

const CHECK_RUN = 'signature.verification_run';
const CHECK_REFUSED = 'signature.verification_refused';
const CHECK_FAILED = 'signature.verification_failed';
const EVIDENCE_EXPORTED = 'signature.evidence_exported';

export interface CheckCaller {
  readonly principal: Principal;
  /** The scope of the caller's seat on the project, as the session built it. */
  readonly scope: RequestScope;
  readonly projectId: string;
}

export interface SignatureChecksDependencies extends RecordedVerificationDependencies {
  readonly database: Pick<Database, 'withScope'>;
  /** Its clock is the one the limit's audit events were written by. */
  readonly audit: Pick<AuditWriter, 'now' | 'record'>;
}

/** One signature the caller may check. */
interface Opened {
  readonly stored: StoredSignature;
  readonly reading: SignatureReading;
  /** Undefined when the sealed statement is damaged. */
  readonly stepId: string | undefined;
}

type Found = Awaited<ReturnType<typeof signaturesCovering>>[number] & {
  readonly relation: SignatureFileRelation;
};

const mayVerify = ({ principal }: CheckCaller, reading: SignatureReading) =>
  decide({ principal, permission: 'signature:verify', resource: reading.resource });

/**
 * Whether the caller reads the step a signature says it was made on. A damaged statement names
 * none: whoever reads a result of the record may then learn that it is damaged.
 */
/** A step that is read is listed with its level; one the statement does not name asks the most. */
export const levelRequired = (reading: SignatureReading, stepId: string | undefined): AcrLevel =>
  (stepId === undefined ? undefined : reading.steps.get(stepId)) ?? 'pm-mfa';

function readsStep(reading: SignatureReading, statement: Buffer): boolean {
  const at = statedStepOf(statement);
  return at === undefined ? reading.steps.size > 0 : reading.steps.has(at.stepId);
}

const damaged = (cause?: unknown) =>
  new SignatureRefusedError(
    'evidenceDamaged',
    'The stored evidence of this signature is damaged. Verify it to see what is wrong.',
    cause === undefined ? undefined : { cause },
  );

const HELD_ELSEWHERE = 'The rest of this evidence is held by the company that signed.';

/**
 * The stored documents as they are; one that cannot be passed on refuses the whole bundle. An
 * envelope says how and when its signer signed in, so another company's is not passed on.
 */
async function bundleOf(
  tx: TenantTransaction,
  stored: StoredSignature,
  organisationId: string,
): Promise<SignatureEvidenceBundle> {
  const { event, key, earlierEnvelopes, earlierSigners } = stored;
  if (key === null) throw damaged();
  const document = (bytes: Buffer): unknown => {
    try {
      return JSON.parse(bytes.toString('utf8')) as unknown;
    } catch (error) {
      throw damaged(error);
    }
  };
  return buildBundle({
    statement: document(event.statement),
    statementSha256: event.statementSha256,
    envelope: document(event.envelope),
    evidenceSha256: event.evidenceSha256,
    sealSignature: event.sealSignature,
    chain: earlierSigners.map((signer, index) =>
      signer.organisationId === organisationId
        ? { envelope: document(earlierEnvelopes[index] ?? Buffer.alloc(0)) }
        : {
            withheld: {
              position: earlierSigners.length - index,
              evidenceSha256: signer.evidenceSha256,
              signedBy: signer.organisationName,
              signedAt: signer.signedAt.toISOString(),
              note: HELD_ELSEWHERE,
            },
          },
    ),
    publicKeys: [key],
    anchor: { verdict: await anchorOf(tx, stored), evidenceSha256: event.evidenceSha256 },
  });
}

/**
 * Checking signatures after they were made. Each answer is for one person: which records they read
 * and which of their steps is decided by the record's module (RULINGS §26).
 */
export class SignatureChecks {
  constructor(private readonly dependencies: SignatureChecksDependencies) {}

  verify(caller: CheckCaller, signatureId: string): Promise<SignatureVerification> {
    return this.run(caller, async (tx) => {
      const { stored, reading, stepId } = await this.open(tx, caller, signatureId);
      const result = await verifyRecorded(tx, this.dependencies, stored, {
        organisationId: caller.principal.orgId,
        minimumAcr: levelRequired(reading, stepId),
      });
      const { recordType, recordId } = stored.event;
      const after = { signatureId, verdict: result.verdict };
      await this.record(tx, caller, CHECK_RUN, { recordType, recordId }, after);
      if (result.verdict === 'invalid') {
        await this.record(tx, caller, CHECK_FAILED, { recordType, recordId }, after);
      }
      return {
        signatureId,
        verdict: result.verdict,
        findings: result.findings.map(({ code, severity, detail }) => ({ code, severity, detail })),
        keyId: result.keyId,
        verifiedAt: result.verifiedAt,
        verifierVersion: result.verifierVersion,
      };
    });
  }

  findByFile(caller: CheckCaller, sha256: string): Promise<SignatureFileCheck> {
    return this.run(caller, async (tx) => {
      const matches = await this.matching(tx, caller, sha256);
      const listed = matches.slice(0, MAX_FILE_MATCHES);
      await this.record(
        tx,
        caller,
        CHECK_RUN,
        { recordType: 'project', recordId: caller.projectId },
        { sha256, signatureIds: listed.map((match) => match.signatureId) },
      );
      return { matches: listed, truncated: matches.length > listed.length };
    });
  }

  evidenceBundle(caller: CheckCaller, signatureId: string): Promise<SignatureEvidenceBundle> {
    return this.run(caller, async (tx) => {
      const { stored, reading, stepId } = await this.open(tx, caller, signatureId);
      const { event } = stored;
      // The bundle carries the signer's login identifiers: it stays with the signer's company.
      if (event.signerOrganisationId !== caller.principal.orgId) throw forbidden();
      if (stepId === undefined) throw damaged();
      await this.assertChainReadable(tx, caller, stored, reading);
      const bundle = await bundleOf(tx, stored, caller.principal.orgId);
      const { recordType, recordId } = event;
      await this.record(
        tx,
        caller,
        CHECK_RUN,
        { recordType, recordId },
        { signatureId, evidence: true },
      );
      await this.record(tx, caller, EVIDENCE_EXPORTED, { recordType, recordId }, { signatureId });
      return bundle;
    });
  }

  /**
   * Every check is counted under a lock on the person, and so is every refusal: otherwise asking
   * for what is not there would be free. A refusal is committed with its count and thrown after.
   */
  private async run<T>(
    caller: CheckCaller,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const done = await this.dependencies.database.withScope(caller.scope, async (tx) => {
      const recent = await recentActions(
        tx,
        { userId: caller.principal.userId, actions: [CHECK_RUN, CHECK_REFUSED] },
        () => this.dependencies.audit.now(),
      );
      if (recent.made >= CHECKS_PER_MINUTE) {
        throw new SigningRateLimitedError(recent.oldestLeavesInSeconds);
      }
      try {
        return { answer: await work(tx) };
      } catch (error) {
        // A refusal is decided before anything is written; a failure of the database is not one.
        if (!(error instanceof DomainError)) throw error;
        const project = { recordType: 'project', recordId: caller.projectId };
        await this.record(tx, caller, CHECK_REFUSED, project, { code: error.code });
        return { refusal: error };
      }
    });
    if ('refusal' in done) throw done.refusal;
    return done.answer;
  }

  /** 404 for a signature the caller may not know of, 403 for one they may not verify. */
  private async open(
    tx: TenantTransaction,
    caller: CheckCaller,
    signatureId: string,
  ): Promise<Opened> {
    const stored = await loadStoredSignature(tx, signatureId);
    if (stored?.event.projectId !== caller.projectId) throw notFound();
    const { recordType, recordId, statement } = stored.event;
    const reading = await this.reading(tx, caller, recordType, recordId);
    if (reading === undefined || !readsStep(reading, statement)) throw notFound();
    const decision = mayVerify(caller, reading);
    if (decision.effect === 'deny') {
      if (decision.visibility === 'hidden') throw notFound();
      throw forbidden();
    }
    return { stored, reading, stepId: statedStepOf(statement)?.stepId };
  }

  private reading(
    tx: TenantTransaction,
    { principal, projectId }: CheckCaller,
    recordType: string,
    recordId: string,
  ): Promise<SignatureReading | undefined> {
    const port = this.dependencies.records.find(recordType)?.reading;
    if (port === undefined) return Promise.resolve(undefined);
    return port.read(tx, { principal, projectId, recordId });
  }

  /**
   * The bundle holds the envelope of every earlier signature of the record. One of a step the
   * caller does not read would tell them that it was signed, and when.
   */
  private async assertChainReadable(
    tx: TenantTransaction,
    caller: CheckCaller,
    { event }: StoredSignature,
    reading: SignatureReading,
  ): Promise<void> {
    const onRecord = await signaturesOnRecord(tx, { ...event, projectId: caller.projectId });
    const unread = onRecord.some(
      (other) =>
        other.signedAt.getTime() < event.signedAt.getTime() &&
        // A damaged one names no step, so it is not one the caller is known to read.
        !reading.steps.has(statedStepOf(other.statement)?.stepId ?? ''),
    );
    if (unread) {
      throw new SignatureRefusedError(
        'subjectNotVisible',
        'The evidence includes a signature of a step that your company does not read.',
      );
    }
  }

  /** The signatures behind these bytes that the caller may check, each once. */
  private async matching(
    tx: TenantTransaction,
    caller: CheckCaller,
    sha256: string,
  ): Promise<SignatureFileMatch[]> {
    const readings = new Map<string, SignatureReading | undefined>();
    const matches = new Map<string, SignatureFileMatch>();
    for (const found of await this.candidates(tx, caller.projectId, sha256)) {
      if (matches.has(found.signatureId)) continue;
      const record = `${found.recordType}:${found.recordId}`;
      if (!readings.has(record)) {
        readings.set(record, await this.reading(tx, caller, found.recordType, found.recordId));
      }
      const reading = readings.get(record);
      if (reading === undefined || !readsStep(reading, found.statement)) continue;
      if (mayVerify(caller, reading).effect === 'deny') continue;
      matches.set(found.signatureId, {
        signatureId: found.signatureId,
        relation: found.relation,
        recordType: found.recordType,
        recordId: found.recordId,
        ref: reading.reference,
        signedAt: found.signedAt.toISOString(),
      });
    }
    return [...matches.values()];
  }

  /** Signatures of the bytes themselves first, then of steps that hold such a file. */
  private async candidates(
    tx: TenantTransaction,
    projectId: string,
    sha256: string,
  ): Promise<Found[]> {
    const signed = await signaturesCovering(tx, { projectId, sha256 });
    const found: Found[] = signed.map((row) => ({ ...row, relation: 'signed' as const }));
    for (const { recordType, reading } of this.dependencies.records.all()) {
      for (const file of (await reading?.filesWithHash(tx, { projectId, sha256 })) ?? []) {
        const onRecord = await signaturesOnRecord(tx, {
          projectId,
          recordType,
          recordId: file.recordId,
        });
        found.push(
          ...onRecord
            .filter((row) => statedStepOf(row.statement)?.stepId === file.stepId)
            // An upload counts only where the signature lists the copy that was made from it.
            .filter(
              (row) => file.signedAs === undefined || statesFile(row.statement, file.signedAs),
            )
            .map((row) => ({ ...row, relation: file.relation })),
        );
      }
    }
    return found;
  }

  private async record(
    tx: TenantTransaction,
    { principal }: CheckCaller,
    action: string,
    record: { readonly recordType: string; readonly recordId: string },
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      ...record,
      after,
    });
  }
}

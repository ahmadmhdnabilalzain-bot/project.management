import type { AcrLevel } from '../../../platform/authz/step-up.js';
import { findAnchor } from '../../../platform/audit/anchor-lookup.js';
import type { PersonDataKeys } from '../../../platform/crypto/person-data-keys.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ParticipationRepository } from '../../auth-session/index.js';
import type { Verdict } from '@pm/signature-core';
import { z } from 'zod';
import { verifyStored } from '../domain/verify-stored.js';
import { listSignatures } from '../signature-read.repository.js';
import { columnKeyFrom, loadStoredSignature } from '../signature-verify.repository.js';
import type { SignableRecords } from './signable-records.js';

/** The two facts of the sealed statement that place a signature in a workflow. */
const statedContext = z.object({
  context: z.object({ stepId: z.uuid(), outcome: z.string() }),
});

export interface HistoryQuestion {
  readonly recordType: string;
  readonly recordId: string;
  /** The company that is asking. */
  readonly organisationId: string;
  /**
   * The steps whose result this caller may read, each with the sign-in level its template asks.
   * A signature of any other step is not in the answer: it would give the result away.
   */
  readonly steps: ReadonlyMap<string, AcrLevel>;
}

export interface SignatureInHistory {
  readonly signatureId: string;
  readonly stepId: string;
  readonly outcome: string;
  readonly signerName: string | null;
  readonly signerOrganisationId: string;
  readonly roleKey: string;
  readonly signedAt: Date;
  readonly verdict: Verdict;
}

export interface SignatureHistoryDependencies {
  readonly records: SignableRecords;
  readonly personKeys: PersonDataKeys;
  readonly people: Pick<ParticipationRepository, 'findProfile'>;
  readonly logger: { warn(fields: Record<string, unknown>, message: string): void };
}

/** The signatures of one record, each verified from its stored rows as it is read. */
export class SignatureHistory {
  constructor(private readonly dependencies: SignatureHistoryDependencies) {}

  async of(tx: TenantTransaction, question: HistoryQuestion): Promise<SignatureInHistory[]> {
    const history: SignatureInHistory[] = [];
    for (const row of await listSignatures(tx, question)) {
      const entry = await this.entry(tx, question, row.signatureId);
      if (entry !== undefined) history.push(entry);
    }
    return history;
  }

  private async entry(
    tx: TenantTransaction,
    question: HistoryQuestion,
    signatureId: string,
  ): Promise<SignatureInHistory | undefined> {
    const stored = await loadStoredSignature(tx, signatureId);
    if (stored === undefined) throw new Error(`Signature ${signatureId} cannot be read back.`);
    const { event } = stored;
    const { context } = statedContext.parse(JSON.parse(event.statement.toString('utf8')));
    const minimumAcr = question.steps.get(context.stepId);
    if (minimumAcr === undefined) return undefined;
    const { records, personKeys, people, logger } = this.dependencies;
    const files = await records
      .find(question.recordType)
      ?.storedFiles?.(tx, { recordId: question.recordId, stepId: context.stepId });
    const anchor = await findAnchor(tx, {
      action: 'signature.created',
      recordType: event.recordType,
      recordId: event.recordId,
      after: {
        signatureId: event.id,
        evidenceSha256: event.evidenceSha256,
        challengeId: event.challengeId,
      },
    });
    const result = await verifyStored(stored, {
      organisationId: question.organisationId,
      columnKey: columnKeyFrom(personKeys, tx),
      requirement: { levelMin: 'basic', acrMin: minimumAcr },
      attachments:
        files === undefined
          ? { status: 'unavailable', reason: 'the signed files cannot be read' }
          : { status: 'ok', value: files },
      anchor: { status: 'ok', value: anchor },
      // No rendition is made from a signature yet.
      rendition: { status: 'ok', value: null },
      verifiedAt: new Date().toISOString(),
    });
    if (result.verdict !== 'valid') {
      logger.warn(
        {
          signatureId,
          recordType: event.recordType,
          recordId: event.recordId,
          verdict: result.verdict,
          findings: result.findings.map((finding) => finding.code),
        },
        'A stored signature did not verify as valid',
      );
    }
    const profile = await people.findProfile(tx, event.signerUserId);
    return {
      signatureId,
      stepId: context.stepId,
      outcome: context.outcome,
      signerName: profile?.displayName ?? null,
      signerOrganisationId: event.signerOrganisationId,
      roleKey: event.roleKey,
      signedAt: event.signedAt,
      verdict: result.verdict,
    };
  }
}

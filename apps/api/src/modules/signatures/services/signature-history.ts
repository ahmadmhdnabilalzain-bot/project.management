import type { AcrLevel } from '../../../platform/authz/step-up.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ParticipationRepository } from '../../auth-session/index.js';
import type { Verdict } from '@pm/signature-core';
import { statedStepOf } from '../domain/stated-step.js';
import { listSignatures } from '../signature-read.repository.js';
import { loadStoredSignature } from '../signature-verify.repository.js';
import { type RecordedVerificationDependencies, verifyRecorded } from './verify-recorded.js';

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

export interface SignatureHistoryDependencies extends RecordedVerificationDependencies {
  readonly people: Pick<ParticipationRepository, 'findProfile'>;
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
    const context = statedStepOf(event.statement);
    // The list names the step and outcome of each entry, which a damaged statement cannot give.
    if (context === undefined) {
      throw new Error(`The sealed statement of signature ${signatureId} is damaged.`);
    }
    const minimumAcr = question.steps.get(context.stepId);
    if (minimumAcr === undefined) return undefined;
    const result = await verifyRecorded(tx, this.dependencies, stored, {
      organisationId: question.organisationId,
      minimumAcr,
    });
    const profile = await this.dependencies.people.findProfile(tx, event.signerUserId);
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

import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * Which requirements of a project have evidence attached (a document, a linked permit, an
 * inspection or a soil record). The generator reads it to decide between withdrawing a row and
 * flagging it when a later pack removes the entry (design §2.4): a row with evidence is never
 * withdrawn.
 *
 * AA-1 has no evidence table yet. AA-2 creates `authority_documents` and replaces
 * `NoEvidenceRecordedYet` with a probe that reads it, in the same PR, so the rule cannot be skipped.
 */
export abstract class RequirementEvidenceProbe {
  abstract requirementKeysWithEvidence(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<ReadonlySet<string>>;
}

/** The AA-1 probe: no module records evidence yet, so no requirement has any. */
export class NoEvidenceRecordedYet extends RequirementEvidenceProbe {
  requirementKeysWithEvidence(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set<string>());
  }
}

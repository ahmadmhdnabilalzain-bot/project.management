import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * Which requirements of a project have evidence attached (a document, a linked permit, an
 * inspection or a soil record). The generator reads it to decide between withdrawing a row and
 * flagging it when a later pack removes the entry (design §2.4): a row with evidence is never
 * withdrawn.
 *
 * The module binds `DocumentEvidenceProbe` (`register/`). A slice that adds another kind of
 * evidence extends that probe in the same PR, so the rule cannot be skipped.
 */
export abstract class RequirementEvidenceProbe {
  abstract requirementKeysWithEvidence(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<ReadonlySet<string>>;
}

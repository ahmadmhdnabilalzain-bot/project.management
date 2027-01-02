/** Which requirements have evidence, so the generator never withdraws one of them. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  authorityDocuments,
  authorityRequirements,
} from '../../../platform/database/schema/index.js';
import { eq } from 'drizzle-orm';
import { RequirementEvidenceProbe } from '../requirement-evidence.js';

export class DocumentEvidenceProbe extends RequirementEvidenceProbe {
  async requirementKeysWithEvidence(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<ReadonlySet<string>> {
    const rows = await tx
      .selectDistinct({ key: authorityRequirements.requirementKey })
      .from(authorityDocuments)
      .innerJoin(
        authorityRequirements,
        eq(authorityRequirements.id, authorityDocuments.requirementId),
      )
      .where(eq(authorityDocuments.projectId, projectId));
    return new Set(rows.map((row) => row.key));
  }
}

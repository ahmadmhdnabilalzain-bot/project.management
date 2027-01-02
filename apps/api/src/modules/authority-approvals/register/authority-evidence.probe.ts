/** Which requirements have evidence, so the generator never withdraws one of them. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  authorityDocuments,
  authorityInspections,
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
    const visited = await tx
      .selectDistinct({ key: authorityRequirements.requirementKey })
      .from(authorityInspections)
      .innerJoin(
        authorityRequirements,
        eq(authorityRequirements.id, authorityInspections.requirementId),
      )
      .where(eq(authorityInspections.projectId, projectId));
    return new Set([...rows, ...visited].map((row) => row.key));
  }
}

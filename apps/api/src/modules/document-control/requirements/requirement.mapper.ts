import type { RequirementDraft, RequirementDrafts, RequirementRevision } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { differenceBetween } from './domain/revision-content.js';
import * as repository from './requirement.repository.js';
import type { StoredDraft, StoredRevision, StoredSystem } from './requirement.repository.js';

export const toDraft = (row: StoredDraft): RequirementDraft => ({
  systemCode: row.systemCode,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  disciplineCode: row.disciplineCode,
  specSectionId: row.specSectionId,
  body: row.body,
  rowVersion: row.rowVersion,
});

export const toDraftSummary = (row: StoredDraft): RequirementDrafts['data'][number] => ({
  systemCode: row.systemCode,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  disciplineCode: row.disciplineCode,
  clauses: row.body.clauses.length,
  makers: row.body.makers.length,
  rowVersion: row.rowVersion,
  updatedAt: row.updatedAt.toISOString(),
});

/** One issued revision, with what changed against the one before it. */
export async function toRevision(
  tx: TenantTransaction,
  system: StoredSystem,
  revision: StoredRevision,
  previous: StoredRevision | undefined,
): Promise<RequirementRevision> {
  const body = await repository.bodyOf(tx, revision);
  return {
    systemId: system.id,
    systemCode: system.systemCode,
    nameEn: revision.nameEn,
    nameAr: revision.nameAr,
    revisionNo: revision.revisionNo,
    basis: revision.basis,
    reason: revision.reason,
    issuedAt: revision.issuedAt.toISOString(),
    contentSha256: revision.contentSha256,
    body,
    difference:
      previous === undefined
        ? null
        : differenceBetween(await repository.bodyOf(tx, previous), body),
  };
}

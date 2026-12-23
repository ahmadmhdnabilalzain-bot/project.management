/** Who is granted a claim beside the contractor that raised it (design section 1). */
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { GrantActor, RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { GrantRole } from '../../platform/grants/index.js';
import { PAYMENT_CLAIM_RECORD_TYPE } from './persistence/schema.js';

export interface ClaimReader {
  readonly organisationId: string;
  readonly partyClass: string;
}

const roleOf = ({ partyClass }: ClaimReader): GrantRole =>
  partyClass === 'consultant' ? 'reviewer' : 'addressee';

/** In the transaction of the contractor, which alone may pass its claim on. */
export async function grantReaders(
  tx: TenantTransaction,
  grants: RecordGrantService,
  actor: GrantActor | 'system',
  claim: { readonly id: string; readonly ownerOrgId: string },
  readers: readonly ClaimReader[],
): Promise<void> {
  for (const reader of readers) {
    if (reader.organisationId === claim.ownerOrgId) continue;
    await grants.grant(tx, actor, {
      recordType: PAYMENT_CLAIM_RECORD_TYPE,
      recordId: claim.id,
      orgId: reader.organisationId,
      grantRole: roleOf(reader),
    });
  }
}

export type ClaimAudit = Pick<AuditWriter, 'record'>;

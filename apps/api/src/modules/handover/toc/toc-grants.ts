/** Who holds the signing record of a certificate, written by the requester at each request. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { HandoverCaller } from '../handover.access.js';
import { TOC_RECORD_TYPE, tocSigningRecord } from '../persistence/toc-schema.js';

export async function grantTocSigners(
  tx: TenantTransaction,
  grants: Pick<RecordGrantService, 'grant'>,
  caller: HandoverCaller,
  record: {
    readonly id: string;
    /** False at the first request, which makes the signing record. */
    readonly exists: boolean;
    readonly signers: readonly string[];
  },
): Promise<void> {
  const { tenantId, orgId, userId } = caller.principal;
  const grant = (organisationId: string, grantRole: 'originator' | 'reviewer') =>
    grants.grant(
      tx,
      { userId },
      { recordType: TOC_RECORD_TYPE, recordId: record.id, orgId: organisationId, grantRole },
    );
  if (!record.exists) {
    // Without RETURNING: the row is hidden from its own writer until the grant below exists.
    await tx
      .insert(tocSigningRecord)
      .values({ id: record.id, tenantId, projectId: caller.projectId });
    await grant(orgId, 'originator');
  }
  for (const organisationId of new Set(record.signers)) {
    if (organisationId !== orgId) await grant(organisationId, 'reviewer');
  }
}

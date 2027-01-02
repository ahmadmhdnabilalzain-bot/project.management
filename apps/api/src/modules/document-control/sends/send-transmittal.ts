/**
 * The transmittal of what leaves for a subcontractor, by email or on paper
 * (docs/design/specified-against-submitted.md §4.3, §4.4). Written in the transaction of the act,
 * as the sending company: nothing leaves that the register does not hold.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from '../submittals/submittal.schema.js';
import type { TransmittalIssuer } from '../transmittals/transmittal.issuer.js';

export interface HandedToSubcontractor {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly fromOrgId: string;
  readonly subcontractor: { readonly participantId: string; readonly orgId: string };
  readonly revision: { readonly id: string; readonly revisionNo: number };
  readonly files: readonly { readonly attachmentId: string; readonly sha256: string }[];
  readonly method: 'email' | 'hand';
}

export async function writeSubcontractorTransmittal(
  issuer: Pick<TransmittalIssuer, 'issueByHand'>,
  tx: TenantTransaction,
  handed: HandedToSubcontractor,
): Promise<string> {
  const { tenantId, projectId, userId, fromOrgId, subcontractor, revision, files, method } = handed;
  return issuer.issueByHand(
    tx,
    { userId },
    {
      tenantId,
      projectId,
      fromOrgId,
      origin: 'manual',
      purpose: 'for_information',
      method,
      items: files.map((file) => ({
        recordType: SUBMITTAL_REVISION_RECORD_TYPE,
        recordId: revision.id,
        documentVersionId: file.attachmentId,
        revisionRef: String(revision.revisionNo),
        fileSha256: file.sha256,
      })),
      recipients: [{ ...subcontractor, kind: 'to', recordOnly: true }],
    },
  );
}

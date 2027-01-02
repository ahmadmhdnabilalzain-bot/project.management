/** A company is addressed only with documents it may already read: a grant on each record. */
import { PROBLEM_CODES } from '@pm/contracts';
import { and, inArray } from 'drizzle-orm';
import { recordPartyGrant } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Addressee } from './addressees.js';
import type { TransmittalItem } from './transmittal.issuer.js';

export async function assertEntitled(
  tx: TenantTransaction,
  items: readonly TransmittalItem[],
  recipients: readonly Addressee[],
): Promise<void> {
  const held = await tx
    .select({
      recordType: recordPartyGrant.recordType,
      recordId: recordPartyGrant.recordId,
      orgId: recordPartyGrant.orgId,
    })
    .from(recordPartyGrant)
    .where(
      and(
        inArray(
          recordPartyGrant.recordId,
          items.map((item) => item.recordId),
        ),
        inArray(
          recordPartyGrant.orgId,
          recipients.map((recipient) => recipient.orgId),
        ),
      ),
    );
  const holds = new Set(held.map((row) => `${row.recordType}/${row.recordId}/${row.orgId}`));
  const everyone = items.every((item) =>
    recipients.every(({ orgId }) => holds.has(`${item.recordType}/${item.recordId}/${orgId}`)),
  );
  if (!everyone) {
    throw new DomainError(
      PROBLEM_CODES.transmittalRecipientNotEntitled,
      422,
      'A company addressed may not read one of the documents. Share it with them first.',
    );
  }
}

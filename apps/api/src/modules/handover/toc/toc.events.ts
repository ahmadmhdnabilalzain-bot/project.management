import { tocCompletionCorrectedV1 } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { HandoverCaller } from '../handover.access.js';
import type { StoredToc } from './toc.repository.js';

export async function emitCompletionCorrected(
  outbox: Pick<Outbox, 'emit'>,
  tx: TenantTransaction,
  caller: HandoverCaller,
  row: StoredToc,
): Promise<void> {
  const { issuerOrgId, issuerKind } = row;
  if (issuerOrgId === null || (issuerKind !== 'engineer' && issuerKind !== 'employer')) {
    throw new Error(`Certificate ${row.id} is recommended and names nobody to certify it.`);
  }
  await outbox.emit(tx, tocCompletionCorrectedV1, {
    aggregateId: row.id,
    aggregateVersion: row.rowVersion + 1,
    projectId: caller.projectId,
    actor: { type: 'user', id: caller.principal.userId },
    payload: { toc_id: row.id, issuer_org_id: issuerOrgId, issuer_kind: issuerKind },
  });
}

/** Writes one entry of the log and the register's copy of it, under the entry's lock. */
import type { CustodyEventRequest } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { EntryRow, RegisterRepository } from '../register.repository.js';
import type { CustodyRepository } from './custody.repository.js';

export interface CustodyStore {
  readonly custody: CustodyRepository;
  readonly register: Pick<RegisterRepository, 'change'>;
}

export async function recordCustody(
  { custody, register }: CustodyStore,
  tx: TenantTransaction,
  entry: Pick<EntryRow, 'id' | 'tenantId' | 'projectId'>,
  event: CustodyEventRequest,
  { userId, at, seq }: { readonly userId: string; readonly at: Date; readonly seq: number },
): Promise<string> {
  const id = randomUUID();
  const { holderOrganisationId: holderOrgId, ...facts } = event;
  await custody.append(
    tx,
    {
      ...facts,
      id,
      holderOrgId,
      tenantId: entry.tenantId,
      projectId: entry.projectId,
      approvedSampleId: entry.id,
      recordedBy: userId,
      createdAt: at,
    },
    seq,
  );
  await register.change(
    tx,
    entry.id,
    {
      custodyState: event.eventKind,
      custodyPlaceText: event.placeText,
      custodyHolderOrgId: holderOrgId,
      custodyRecordedAt: at,
    },
    at,
  );
  return id;
}

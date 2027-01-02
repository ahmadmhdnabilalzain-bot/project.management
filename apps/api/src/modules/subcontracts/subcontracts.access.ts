/**
 * Which subcontracts exist for a caller: those its company employs. Anybody else, whatever their
 * role in the project, gets `404` (L-055).
 */
import {
  contractParties,
  type ContractHeader,
  getContract,
  listContracts,
} from '../contracts/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { SubcontractCaller } from './subcontracts.decisions.js';
import { notASubcontract, subcontractNotFound } from './subcontracts.errors.js';

export interface OwnSubcontract extends ContractHeader {
  readonly subcontractorParticipantId: string | null;
}

async function owned(
  tx: TenantTransaction,
  caller: SubcontractCaller,
  header: ContractHeader,
): Promise<OwnSubcontract | undefined> {
  const parties = await contractParties(tx, header.id);
  const employs = parties.some(
    (party) => party.role === 'employer' && party.participantId === caller.participantId,
  );
  if (!employs) return undefined;
  const subcontractor = parties.find((party) => party.role === 'contractor');
  return { ...header, subcontractorParticipantId: subcontractor?.participantId ?? null };
}

export async function ownSubcontract(
  tx: TenantTransaction,
  caller: SubcontractCaller,
  contractId: string,
): Promise<OwnSubcontract> {
  const header = await getContract(tx, contractId);
  const mine = header === null ? undefined : await owned(tx, caller, header);
  if (mine === undefined) throw subcontractNotFound();
  if (mine.kind !== 'subcontract') throw notASubcontract();
  return mine;
}

export async function ownSubcontracts(
  tx: TenantTransaction,
  caller: SubcontractCaller,
  limit: number,
): Promise<OwnSubcontract[]> {
  const headers = await listContracts(tx, {
    kind: 'subcontract',
    participantId: caller.participantId,
  });
  const found: OwnSubcontract[] = [];
  for (const header of headers) {
    const mine = await owned(tx, caller, header);
    if (mine !== undefined) found.push(mine);
    if (found.length === limit) break;
  }
  return found;
}

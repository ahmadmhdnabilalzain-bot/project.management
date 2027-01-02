/** Who may raise a record of change: the company that is the contractor of the main contract. */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  contractParties,
  getContract,
  type ContractCaller,
  type ContractHeader,
} from '../contracts/index.js';

export interface ContractorRefusals {
  readonly noContract: () => Error;
  readonly notContractor: () => Error;
  readonly notMain: () => Error;
}

export async function contractOfContractor(
  tx: TenantTransaction,
  caller: ContractCaller,
  contractId: string,
  refusals: ContractorRefusals,
): Promise<ContractHeader> {
  const contract = await getContract(tx, contractId);
  if (contract === null) throw refusals.noContract();
  const parties = await contractParties(tx, contractId);
  const contractor = parties.some(
    (party) => party.participantId === caller.participantId && party.role === 'contractor',
  );
  if (!contractor) throw refusals.notContractor();
  if (contract.kind !== 'main') throw refusals.notMain();
  return contract;
}

/** A caller's place on a contract: who raises a record of change, and who may see its money. */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  contractParties,
  getContract,
  MONEY_SIDE_ROLES,
  type ContractCaller,
  type ContractHeader,
} from '../contracts/index.js';
import type { VariationDecisions } from './variation.decisions.js';

/** One of the two contracting parties, with `contract:view_value`: the money wall (L-086). */
export async function onMoneySide(
  tx: TenantTransaction,
  caller: ContractCaller,
  contractId: string,
  decisions: Pick<VariationDecisions, 'may'>,
): Promise<boolean> {
  const parties = await contractParties(tx, contractId);
  const party = parties.some(
    (entry) =>
      entry.participantId === caller.participantId && MONEY_SIDE_ROLES.includes(entry.role),
  );
  return party && decisions.may(caller, 'contract:view_value');
}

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

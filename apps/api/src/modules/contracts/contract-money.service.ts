/**
 * The money of a contract: its value and the approval limits under it. Both are read by the two
 * contracting parties only, with `contract:view_value`, and every read is audited. A caller who
 * sees the header but not the money is told so, the same whether or not anything was entered.
 */
import type { ContractAuthority, ContractValueInput, ContractValueView } from '@pm/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ContractCaller } from './contract-caller.js';
import type { ContractDecisions } from './contract-decisions.js';
import { getContractValue, setContractValue } from './contract-commercial.repository.js';
import {
  contractValueNotEntered,
  contractValueNotShown,
  redactedDatabaseError,
  toContractError,
} from './contract-errors.js';
import type { ContractRecords } from './contract-records.js';
import type { ContractRegisterService } from './contract-register.service.js';
import { MONEY_SIDE_ROLES } from './contract-values.js';
import { contractParties } from './contracts.repository.js';
import { contractPartyAuthority } from './persistence/schema.js';

export interface ContractMoneyDependencies {
  readonly register: Pick<ContractRegisterService, 'get' | 'writable' | 'bump'>;
  readonly records: ContractRecords;
  readonly decisions: ContractDecisions;
}

/** Wire integers to the column's `bigint`. */
function toStorable(value: ContractValueInput) {
  return {
    currency: value.currency,
    contractSumMinor: BigInt(value.contractSumMinor),
    contractSumAedMinor: BigInt(value.contractSumAedMinor),
  };
}

export interface VersionedAuthority {
  readonly rowVersion: number;
  readonly items: ContractAuthority[];
}

export class ContractMoneyService {
  constructor(private readonly deps: ContractMoneyDependencies) {}

  async value(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<ContractValueView> {
    await this.assertShown(tx, caller, contractId, 'contract:view');
    const stored = await getContractValue(tx, contractId);
    if (stored === null) throw contractValueNotEntered();
    await this.deps.records.note(tx, caller, 'contract_value.read', contractId);
    return {
      currency: stored.currency,
      contractSumMinor: Number(stored.contractSumMinor),
      contractSumAedMinor: Number(stored.contractSumAedMinor),
      rowVersion: stored.rowVersion,
    };
  }

  async setValue(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    input: ContractValueInput,
    ifMatch: number | undefined,
  ): Promise<ContractValueView> {
    await this.assertShown(tx, caller, contractId, 'contract:edit');
    await this.deps.register.writable(tx, caller, contractId);
    const stored = await setContractValue(tx, contractId, toStorable(input), ifMatch);
    await this.deps.records.valueChanged(tx, caller, contractId, stored.rowVersion);
    return { ...input, rowVersion: stored.rowVersion };
  }

  /** The limits, with the version of the contract they belong to (the `If-Match` of a change). */
  async authority(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    participantId: string,
  ): Promise<VersionedAuthority> {
    await this.assertShown(tx, caller, contractId, 'contract:view');
    await this.deps.records.note(tx, caller, 'contract_authority.read', contractId, {
      subjectParticipantId: participantId,
    });
    const { rowVersion } = await this.deps.register.get(tx, contractId);
    return { rowVersion, items: await this.delegations(tx, contractId, participantId) };
  }

  async setAuthority(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    participantId: string,
    input: ContractAuthority,
    ifMatch: () => number,
  ): Promise<VersionedAuthority> {
    await this.assertShown(tx, caller, contractId, 'contract:edit');
    await this.deps.register.writable(tx, caller, contractId);
    const rowVersion = await this.deps.register.bump(tx, contractId, ifMatch());
    const limit = input.approvalLimitMinor === null ? null : BigInt(input.approvalLimitMinor);
    try {
      await tx.execute(sql`
        select set_contract_party_authority(${contractId}, ${participantId}, ${input.role},
                                            ${input.delegationRef}, ${limit})`);
    } catch (error) {
      throw toContractError(error) ?? redactedDatabaseError(error);
    }
    await this.deps.records.note(tx, caller, 'contract_authority.set', contractId, {
      subjectParticipantId: participantId,
      role: input.role,
    });
    return { rowVersion, items: await this.delegations(tx, contractId, participantId) };
  }

  private async delegations(
    tx: TenantTransaction,
    contractId: string,
    participantId: string,
  ): Promise<ContractAuthority[]> {
    const rows = await tx
      .select({
        role: contractPartyAuthority.role,
        delegationRef: contractPartyAuthority.delegationRef,
        approvalLimitMinor: contractPartyAuthority.approvalLimitMinor,
      })
      .from(contractPartyAuthority)
      .where(
        and(
          eq(contractPartyAuthority.contractId, contractId),
          eq(contractPartyAuthority.participantId, participantId),
        ),
      )
      .orderBy(asc(contractPartyAuthority.role));
    return rows.map((row) => ({
      role: row.role as ContractAuthority['role'],
      delegationRef: row.delegationRef,
      approvalLimitMinor: row.approvalLimitMinor === null ? null : Number(row.approvalLimitMinor),
    }));
  }

  /** `404` for no such contract; `403 CONTRACT_VALUE_NOT_SHOWN` off the money side. */
  private async assertShown(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    permission: 'contract:view' | 'contract:edit',
  ): Promise<void> {
    const { register, decisions } = this.deps;
    await register.get(tx, contractId);
    const parties = await contractParties(tx, contractId);
    const moneySide = parties.some(
      (party) =>
        party.participantId === caller.participantId && MONEY_SIDE_ROLES.includes(party.role),
    );
    if (!moneySide || !decisions.may(caller, 'contract:view_value')) {
      const reason = 'VALUE_NOT_SHOWN';
      const error = contractValueNotShown();
      throw decisions.refuse(caller, 'contract:view_value', reason, contractId, error);
    }
    decisions.require(caller, permission, contractId);
  }
}

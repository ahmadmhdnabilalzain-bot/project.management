/**
 * The audit entry and the outbox event of each write, in the writing transaction. Identifiers only:
 * an amount or a text of a contract never goes into either.
 */
import {
  contractCommercialChangedV1,
  contractCreatedV1,
  contractDateAdjustedV1,
  contractPartyChangedV1,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { ContractCaller } from './contract-caller.js';
import type { ContractKind, ContractRole } from './contract-values.js';

export type ContractAuditAction =
  | 'contract.created'
  | 'contract.updated'
  | 'contract_date.appended'
  | 'contract_party.added'
  | 'contract_party.removed'
  | 'contract_authority.set'
  | 'contract_authority.read'
  | 'contract_value.set'
  | 'contract_value.read';

export class ContractRecords {
  constructor(
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly outbox: Pick<Outbox, 'emit'>,
  ) {}

  async note(
    tx: TenantTransaction,
    caller: ContractCaller,
    action: ContractAuditAction,
    contractId: string,
    identifiers: Readonly<Record<string, string | number>> = {},
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: 'contract',
      recordId: contractId,
      after: { projectId: caller.projectId, participantId: caller.participantId, ...identifiers },
    });
  }

  async created(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    kind: ContractKind,
  ): Promise<void> {
    await this.note(tx, caller, 'contract.created', contractId);
    await this.outbox.emit(tx, contractCreatedV1, {
      aggregateId: contractId,
      aggregateVersion: 1,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: { contract_id: contractId, kind },
    });
  }

  async partyChanged(
    tx: TenantTransaction,
    caller: ContractCaller,
    change: {
      readonly contractId: string;
      readonly participantId: string;
      readonly role: ContractRole;
      readonly change: 'added' | 'removed';
      readonly rowVersion: number;
    },
  ): Promise<void> {
    const { contractId, participantId, role } = change;
    await this.note(tx, caller, `contract_party.${change.change}`, contractId, {
      subjectParticipantId: participantId,
      role,
    });
    await this.outbox.emit(tx, contractPartyChangedV1, {
      aggregateId: contractId,
      aggregateVersion: change.rowVersion,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: {
        contract_id: contractId,
        participant_id: participantId,
        role,
        change: change.change,
      },
    });
  }

  async dateAppended(
    tx: TenantTransaction,
    caller: ContractCaller,
    entry: {
      readonly contractId: string;
      readonly seq: number;
      readonly daysDelta: number;
      readonly dateAfter: string;
      readonly eotClaimId: string | null;
    },
  ): Promise<void> {
    const { contractId, seq } = entry;
    await this.note(tx, caller, 'contract_date.appended', contractId, { seq });
    await this.outbox.emit(tx, contractDateAdjustedV1, {
      aggregateId: contractId,
      aggregateVersion: seq,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: {
        contract_id: contractId,
        seq,
        days_delta: entry.daysDelta,
        date_after: entry.dateAfter,
        eot_claim_id: entry.eotClaimId,
      },
    });
  }

  async valueChanged(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    rowVersion: number,
  ): Promise<void> {
    await this.note(tx, caller, 'contract_value.set', contractId, { rowVersion });
    await this.outbox.emit(tx, contractCommercialChangedV1, {
      aggregateId: contractId,
      aggregateVersion: rowVersion,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: { contract_id: contractId, row_version: rowVersion },
    });
  }
}

/** Who writes what. Reading is the register's own rule (`conContractParty`, `conMoneySide`). */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import { currentParticipantId } from '../../../platform/database/schema/current-scope.js';
import { callerIsActive, onContract, pmApp } from '../../contracts/persistence/policies.js';
import { MONEY_SIDE_ROLES } from '../../contracts/contract-values.js';

interface ContractRow {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}

const activeParty = (table: ContractRow, roles?: readonly string[]): SQL =>
  sql`${onContract(table, roles)} and ${callerIsActive(table)}`;

/** A term is stated by a contracting party, in its own name. */
export const termInsert = (table: ContractRow & { readonly enteredByParticipantId: AnyPgColumn }) =>
  pgPolicy('con_party_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: sql`${activeParty(table, MONEY_SIDE_ROLES)} and ${table.enteredByParticipantId} = ${currentParticipantId}`,
  });

/** An event is recorded by a party of the contract, in its own name. */
export const eventInsert = (
  table: ContractRow & { readonly recordedByParticipantId: AnyPgColumn },
) =>
  pgPolicy('con_party_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: sql`${activeParty(table)} and ${table.recordedByParticipantId} = ${currentParticipantId}`,
  });

interface NoticeColumns extends ContractRow {
  readonly servedByParticipantId: AnyPgColumn;
  readonly servedToParticipantIds: AnyPgColumn;
}

/** Sent in the caller's own name, to other companies of the same contract and to nobody else. */
export const noticeInsert = (table: NoticeColumns) =>
  pgPolicy('con_party_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: sql`${activeParty(table)} and ${table.servedByParticipantId} = ${currentParticipantId} and ${table.servedByParticipantId} <> all(${table.servedToParticipantIds}) and not exists (select 1 from unnest(${table.servedToParticipantIds}) as recipient(id) where not exists (select 1 from contract_party other where other.tenant_id = ${table.tenantId} and other.contract_id = ${table.contractId} and other.participant_id = recipient.id))`,
  });

/** The sender and the companies it was served on record what happened to it. */
export const noticeUpdate = (table: NoticeColumns) => {
  const concerned = sql`${activeParty(table)} and ${currentParticipantId} = any(array_prepend(${table.servedByParticipantId}, ${table.servedToParticipantIds}))`;
  return pgPolicy('con_party_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: concerned,
    withCheck: concerned,
  });
};

/**
 * The checklist is kept by the two contracting parties: a new item carries its author's company,
 * and either of them may move it on.
 */
export const mobilisationInsert = (
  table: ContractRow & { readonly addedByParticipantId: AnyPgColumn },
) =>
  pgPolicy('con_party_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: sql`${activeParty(table, MONEY_SIDE_ROLES)} and ${table.addedByParticipantId} = ${currentParticipantId}`,
  });

export const mobilisationUpdate = (table: ContractRow) =>
  pgPolicy('con_party_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: activeParty(table, MONEY_SIDE_ROLES),
    withCheck: activeParty(table, MONEY_SIDE_ROLES),
  });

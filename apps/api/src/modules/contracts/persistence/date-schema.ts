/** The contract-date ledger (variations section 6.3a). Apart from `schema.ts`, to keep both readable. */
import { CONTRACT_DATE_KINDS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentParticipantId } from '../../../platform/database/schema/current-scope.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { callerIsActive, onContract, pmApp, tenantProjectScope } from './policies.js';
import { contract } from './schema.js';

/**
 * The completion date of a main contract and every change to it: WSH, no amount, insert-only (the
 * trigger of the migration also keeps the chain gap-free and refuses a contract that is over).
 */
export const contractDateEntries = pgTable(
  'contract_date_entries',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    /** Always `main`: the foreign key to the header refuses every other kind. */
    contractKind: text('contract_kind').notNull().default('main'),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    dateBefore: date('date_before'),
    dateAfter: date('date_after').notNull(),
    daysDelta: integer('days_delta').notNull(),
    correctsSeq: integer('corrects_seq'),
    /** What a correction stated for the entry it names; `dateAfter` is the date that follows. */
    dateStated: date('date_stated'),
    /** The variations tables add the foreign key to the claim; one claim extends once. */
    eotClaimId: uuid('eot_claim_id'),
    reason: text('reason').notNull(),
    enteredByParticipantId: uuid('entered_by_participant_id').notNull(),
    enteredAt: timestamp('entered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'contract_date_entries_pk',
      columns: [table.tenantId, table.contractId, table.seq],
    }),
    check('contract_date_entries_main_only', sql`${table.contractKind} = 'main'`),
    check('contract_date_entries_kind_valid', inList(table.kind, CONTRACT_DATE_KINDS)),
    check(
      'contract_date_entries_first_is_initial',
      sql`(${table.seq} = 1) = (${table.kind} = 'initial') and (${table.seq} = 1) = (${table.dateBefore} is null)`,
    ),
    check(
      'contract_date_entries_days_match',
      sql`${table.daysDelta} = coalesce(${table.dateAfter} - ${table.dateBefore}, 0)`,
    ),
    check(
      'contract_date_entries_correction_names_entry',
      sql`(${table.kind} = 'correction') = (${table.correctsSeq} is not null) and (${table.correctsSeq} is null or ${table.correctsSeq} < ${table.seq})`,
    ),
    check(
      'contract_date_entries_eot_has_claim',
      sql`(${table.kind} = 'eot_accepted') = (${table.eotClaimId} is not null) and (${table.kind} <> 'eot_accepted' or ${table.daysDelta} > 0)`,
    ),
    check(
      'contract_date_entries_correction_states_date',
      sql`(${table.kind} = 'correction') = (${table.dateStated} is not null)`,
    ),
    check(
      'contract_date_entries_dates_in_range',
      sql`${table.dateAfter} between '2000-01-01' and '2100-12-31' and (${table.dateStated} is null or ${table.dateStated} between '2000-01-01' and '2100-12-31')`,
    ),
    check('contract_date_entries_reason_not_blank', sql`length(btrim(${table.reason})) > 0`),
    foreignKey({
      name: 'contract_date_entries_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contract_date_entries_main_fk',
      columns: [table.tenantId, table.contractId, table.contractKind],
      foreignColumns: [contract.tenantId, contract.id, contract.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contract_date_entries_corrects_fk',
      columns: [table.tenantId, table.contractId, table.correctsSeq],
      foreignColumns: [table.tenantId, table.contractId, table.seq],
    }),
    foreignKey({
      name: 'contract_date_entries_entered_by_fk',
      columns: [table.tenantId, table.projectId, table.enteredByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    uniqueIndex('contract_date_entries_eot_claim_uq')
      .on(table.tenantId, table.eotClaimId)
      .where(sql`${table.eotClaimId} is not null`),
    tenantProjectScope(table),
    // An active party of the contract writes, under its own participant. Which role may write which
    // kind of entry is held by the trigger of the migration: a policy states no alternatives (R9).
    pgPolicy('con_party_insert', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: sql`${table.enteredByParticipantId} = ${currentParticipantId} and ${callerIsActive(table)} and ${onContract(table)}`,
    }),
  ],
).enableRLS();

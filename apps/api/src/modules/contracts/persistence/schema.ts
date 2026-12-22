/**
 * Contracts, their parties and their money (ADR-0005 Amendment 4, `docs/design/contracts-minimal.md`).
 *
 * `contract` and `contract_party` are WSH: they say who is on which contract and hold no amount.
 * `contract_party_authority` and `contract_commercial` are CON and hold the money. The policies
 * below are the access rule; the triggers and the SECURITY DEFINER functions that write parties are
 * in the migration.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { projects } from '../../../platform/database/schema/projects.js';
import {
  CONTRACT_FORMS,
  CONTRACT_KINDS,
  CONTRACT_ROLES,
  DELEGATED_ROLES,
  MONEY_WRITER_ROLE,
  PRICING_BASES,
} from '../contract-values.js';
import {
  activeEmployerOf,
  callerIsActive,
  conContractParty,
  conMoneySide,
  definerScope,
  onContract,
  pmApp,
  pmWorkflowDefiner,
  tenantProjectScope,
  inScope,
} from './policies.js';

const xid8 = customType<{ data: string }>({ dataType: () => 'xid8' });

export const contract = pgTable(
  'contract',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').notNull(),
    contractForm: text('contract_form'),
    pricingBasis: text('pricing_basis'),
    parentContractId: uuid('parent_contract_id'),
    reference: text('reference').notNull(),
    title: text('title'),
    /** Set by the insert trigger from the transaction's participant, never by the caller. */
    createdByParticipantId: uuid('created_by_participant_id').notNull(),
    createdXid: xid8('created_xid')
      .notNull()
      .default(sql`pg_current_xact_id()`),
    /** Set by the insert trigger: the first parentless `main` contract of the project. */
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('contract_tenant_id_id_uq').on(table.tenantId, table.id),
    unique('contract_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('contract_tenant_id_kind_uq').on(table.tenantId, table.id, table.kind),
    unique('contract_reference_uq').on(table.tenantId, table.projectId, table.reference),
    // A typed reference is one in any letter case, whatever the writer locks.
    uniqueIndex('contract_reference_folded_uq').on(
      table.tenantId,
      table.projectId,
      sql`upper(${table.reference})`,
    ),
    uniqueIndex('contract_primary_uq')
      .on(table.tenantId, table.projectId)
      .where(sql`${table.isPrimary}`),
    check('contract_kind_valid', inList(table.kind, CONTRACT_KINDS)),
    check('contract_form_valid', inList(table.contractForm, CONTRACT_FORMS)),
    check('contract_pricing_basis_valid', inList(table.pricingBasis, PRICING_BASES)),
    check('contract_row_version_positive', sql`${table.rowVersion} >= 1`),
    foreignKey({
      name: 'contract_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contract_parent_fk',
      columns: [table.tenantId, table.projectId, table.parentContractId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contract_creator_fk',
      columns: [table.tenantId, table.projectId, table.createdByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    definerScope(table),
    // Every participant of the project reads a header; only its active employer edits it.
    pgPolicy('con_employer_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: activeEmployerOf({ tenantId: table.tenantId, contractId: table.id }),
      withCheck: activeEmployerOf({ tenantId: table.tenantId, contractId: table.id }),
    }),
  ],
).enableRLS();

export const contractParty = pgTable(
  'contract_party',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'contract_party_pk',
      columns: [table.tenantId, table.contractId, table.participantId, table.role],
    }),
    uniqueIndex('contract_party_contracting_uq')
      .on(table.tenantId, table.contractId, table.role)
      .where(sql`${table.role} in ('employer', 'contractor')`),
    index('contract_party_participant_idx').on(table.tenantId, table.participantId),
    check('contract_party_role_valid', inList(table.role, CONTRACT_ROLES)),
    foreignKey({
      name: 'contract_party_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contract_party_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contract_party_participant_fk',
      columns: [table.tenantId, table.projectId, table.participantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    definerScope(table),
    pgPolicy('definer_read', {
      as: 'permissive',
      for: 'select',
      to: pmWorkflowDefiner,
      using: inScope(table),
    }),
  ],
).enableRLS();

/** A PMC's or PQS's delegation and approval limit: money, so CON and never on `contract_party`. */
export const contractPartyAuthority = pgTable(
  'contract_party_authority',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    role: text('role').notNull(),
    delegationRef: uuid('delegation_ref'),
    approvalLimitMinor: bigint('approval_limit_minor', { mode: 'bigint' }),
  },
  (table) => [
    primaryKey({
      name: 'contract_party_authority_pk',
      columns: [table.tenantId, table.contractId, table.participantId, table.role],
    }),
    check('contract_party_authority_role_valid', inList(table.role, DELEGATED_ROLES)),
    check(
      'contract_party_authority_limit_not_negative',
      sql`${table.approvalLimitMinor} is null or ${table.approvalLimitMinor} >= 0`,
    ),
    foreignKey({
      name: 'contract_party_authority_party_fk',
      columns: [table.tenantId, table.contractId, table.participantId, table.role],
      foreignColumns: [
        contractParty.tenantId,
        contractParty.contractId,
        contractParty.participantId,
        contractParty.role,
      ],
    }).onDelete('cascade'),
    foreignKey({
      name: 'contract_party_authority_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    definerScope(table),
    conContractParty(table),
    conMoneySide(table),
  ],
).enableRLS();

/** Whoever records a value signs it as the participant it acts for, never as another. */
const setByCaller = (table: { setByParticipantId: AnyPgColumn }) =>
  sql`${table.setByParticipantId} = nullif(current_setting('app.participant_id', true), '')::uuid`;

/** The value of a contract: one row per contract, written by its employer. */
export const contractCommercial = pgTable(
  'contract_commercial',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    currency: text('currency').notNull(),
    contractSumMinor: bigint('contract_sum_minor', { mode: 'bigint' }).notNull(),
    contractSumAedMinor: bigint('contract_sum_aed_minor', { mode: 'bigint' }).notNull(),
    setByParticipantId: uuid('set_by_participant_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'contract_commercial_pk', columns: [table.tenantId, table.contractId] }),
    check('contract_commercial_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      'contract_commercial_sums_not_negative',
      sql`${table.contractSumMinor} >= 0 and ${table.contractSumAedMinor} >= 0`,
    ),
    // Glossary C-33: an AED contract has one amount. Written without OR, which no rule may use.
    check(
      'contract_commercial_aed_match',
      sql`case when ${table.currency} = 'AED' then ${table.contractSumAedMinor} = ${table.contractSumMinor} else true end`,
    ),
    foreignKey({
      name: 'contract_commercial_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contract_commercial_set_by_fk',
      columns: [table.tenantId, table.projectId, table.setByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    pgPolicy('con_employer_insert', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: sql`${onContract(table, [MONEY_WRITER_ROLE])} and ${callerIsActive(table)} and ${setByCaller(table)}`,
    }),
    pgPolicy('con_employer_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: sql`${onContract(table, [MONEY_WRITER_ROLE])} and ${callerIsActive(table)}`,
      withCheck: sql`${onContract(table, [MONEY_WRITER_ROLE])} and ${callerIsActive(table)} and ${setByCaller(table)}`,
    }),
  ],
).enableRLS();

/**
 * Contracts, their parties and their money (ADR-0005 Amendment 4, `docs/design/contracts-minimal.md`).
 *
 * `contract` and `contract_party` are WSH: they say who is on which contract and hold no amount.
 * `contract_party_authority` and `contract_commercial` are CON and hold the money. The policies
 * below are the access rule; the triggers and the SECURITY DEFINER functions that write parties are
 * in the migration.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentParticipantId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { projects } from '../../../platform/database/schema/projects.js';
import {
  CONTRACT_FORMS,
  CONTRACT_KINDS,
  CONTRACT_ROLES,
  DELEGATED_ROLES,
  MONEY_SIDE_ROLES,
  MONEY_WRITER_ROLE,
  PRICING_BASES,
} from '../contract-values.js';

const pmApp = pgRole('pm_app').existing();
/** Owner of the party functions (RULINGS §3, §6): NOLOGIN, reaches the contract tables only. */
const pmContractDefiner = pgRole('pm_contract_definer').existing();
/** The work-item functions check that the caller is on the contract before they act (R10). */
const pmWorkflowDefiner = pgRole('pm_workflow_definer').existing();

const xid8 = customType<{ data: string }>({ dataType: () => 'xid8' });

interface ScopedColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

const inScope = (table: ScopedColumns): SQL =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

const tenantProjectScope = (table: ScopedColumns) =>
  pgPolicy('tenant_project_scope', {
    as: 'permissive',
    for: 'all',
    to: pmApp,
    using: inScope(table),
    withCheck: inScope(table),
  });

const definerScope = (table: ScopedColumns) =>
  pgPolicy('definer_scope', {
    as: 'permissive',
    for: 'all',
    to: pmContractDefiner,
    using: inScope(table),
    withCheck: inScope(table),
  });

interface ContractRow {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}

/** The caller's participant holds a row on the contract, in one of `roles` when roles are named. */
const onContract = (table: ContractRow, roles?: readonly string[]): SQL => {
  const holding =
    roles === undefined
      ? sql``
      : sql` and ${sql.raw(`c.role in (${roles.map((role) => `'${role}'`).join(', ')})`)}`;
  return sql`exists (select 1 from contract_party c where c.tenant_id = ${table.tenantId} and c.contract_id = ${table.contractId} and c.participant_id = ${currentParticipantId}${holding})`;
};

/** The money writer is an active participant: a suspended party reads and writes nothing new. */
const callerIsActive = (table: { readonly tenantId: AnyPgColumn }): SQL =>
  sql`exists (select 1 from participants p where p.tenant_id = ${table.tenantId} and p.id = ${currentParticipantId} and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null)`;

/** CON class policy: a member of the contract, in any role. */
const conContractParty = (table: ContractRow) =>
  pgPolicy('con_contract_party', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: onContract(table),
    withCheck: onContract(table),
  });

/**
 * Money is read by the two contracting parties only (RULINGS §6 and §14, L-062). Opening it to
 * another role is a change of `MONEY_SIDE_ROLES`, one migration and one test.
 */
const conMoneySide = (table: ContractRow) =>
  pgPolicy('con_money_side', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: onContract(table, MONEY_SIDE_ROLES),
    withCheck: onContract(table, MONEY_SIDE_ROLES),
  });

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
      withCheck: sql`${onContract(table, [MONEY_WRITER_ROLE])} and ${callerIsActive(table)}`,
    }),
    pgPolicy('con_employer_update', {
      as: 'restrictive',
      for: 'update',
      to: pmApp,
      using: sql`${onContract(table, [MONEY_WRITER_ROLE])} and ${callerIsActive(table)}`,
      withCheck: sql`${onContract(table, [MONEY_WRITER_ROLE])} and ${callerIsActive(table)}`,
    }),
  ],
).enableRLS();

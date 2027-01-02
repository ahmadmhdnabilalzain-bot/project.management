/**
 * The row-level policies of the contract tables: the access rule of the register (ADR-0005
 * Amendment 4, RULINGS §6 and §14).
 */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import {
  currentParticipantId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { MONEY_SIDE_ROLES, MONEY_WRITER_ROLE } from '../contract-values.js';

export const pmApp = pgRole('pm_app').existing();
/** Owner of the party functions (RULINGS §3, §6): NOLOGIN, reaches the contract tables only. */
export const pmContractDefiner = pgRole('pm_contract_definer').existing();
/** The work-item functions check that the caller is on the contract before they act (R10). */
export const pmWorkflowDefiner = pgRole('pm_workflow_definer').existing();

interface ScopedColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

export const inScope = (table: ScopedColumns): SQL =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

export const tenantProjectScope = (table: ScopedColumns) =>
  pgPolicy('tenant_project_scope', {
    as: 'permissive',
    for: 'all',
    to: pmApp,
    using: inScope(table),
    withCheck: inScope(table),
  });

export const definerScope = (table: ScopedColumns) =>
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
export const onContract = (table: ContractRow, roles?: readonly string[]): SQL => {
  const holding =
    roles === undefined
      ? sql``
      : sql` and ${sql.raw(`c.role in (${roles.map((role) => `'${role}'`).join(', ')})`)}`;
  return sql`exists (select 1 from contract_party c where c.tenant_id = ${table.tenantId} and c.contract_id = ${table.contractId} and c.participant_id = ${currentParticipantId}${holding})`;
};

/** The caller takes part in the project: a login, not removed, in one of `statuses`. */
const callerHasStatus = (
  table: { readonly tenantId: AnyPgColumn },
  statuses: readonly ('active' | 'suspended')[],
): SQL =>
  sql`exists (select 1 from participants p where p.tenant_id = ${table.tenantId} and p.id = ${currentParticipantId} and ${sql.raw(`p.status in (${statuses.map((status) => `'${status}'`).join(', ')})`)} and p.access_mode = 'user' and p.deleted_at is null)`;

/** The money writer is an active participant: a suspended party reads and writes nothing new. */
export const callerIsActive = (table: { readonly tenantId: AnyPgColumn }): SQL =>
  callerHasStatus(table, ['active']);

/** Who still reads money: as for record grants, a removed or deleted party reads nothing. */
const readsMoney = (table: ContractRow): SQL =>
  sql`${onContract(table, MONEY_SIDE_ROLES)} and ${callerHasStatus(table, ['active', 'suspended'])}`;

export const activeEmployerOf = (row: ContractRow): SQL =>
  sql`${onContract(row, [MONEY_WRITER_ROLE])} and ${callerIsActive(row)}`;

/** The contracting contractor, while it takes part. */
export const activeContractorOf = (row: ContractRow): SQL =>
  sql`${onContract(row, ['contractor'])} and ${callerIsActive(row)}`;

/** A member who still takes part: a removed or deleted party keeps its row and loses the access. */
const liveMember = (table: ContractRow): SQL =>
  sql`${onContract(table)} and ${callerHasStatus(table, ['active', 'suspended'])}`;

/** The employer or the consultant on the contract, while it takes part: who reviews a change. */
export const activeReviewerOf = (row: ContractRow): SQL =>
  sql`${onContract(row, [MONEY_WRITER_ROLE, 'engineer', 'pmc'])} and ${callerIsActive(row)}`;

/**
 * `conMoneySide` for a table that also holds rows with no money in them: those `open` picks are left
 * to `conContractParty`. Same policy name, because it is the same wall.
 */
export const conMoneySideSave = (table: ContractRow, open: SQL) => {
  const walled = sql`case when ${open} then true else ${readsMoney(table)} end`;
  return pgPolicy('con_money_side', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: walled,
    withCheck: walled,
  });
};

/** CON class policy: a live member of the contract, in any role. */
export const conContractParty = (table: ContractRow) =>
  pgPolicy('con_contract_party', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: liveMember(table),
    withCheck: liveMember(table),
  });

/**
 * Money is read by the two contracting parties only (RULINGS §6 and §14, L-062). Opening it to
 * another role is a change of `MONEY_SIDE_ROLES`, one migration and one test.
 */
export const conMoneySide = (table: ContractRow) =>
  pgPolicy('con_money_side', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: readsMoney(table),
    withCheck: readsMoney(table),
  });

/**
 * Cost codes and budget (`docs/design/commercial.md`). Every table is PRV: a company's budget and
 * committed cost are read by that company alone.
 */
import { BUDGET_AMOUNT_MAX } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { contract } from '../../contracts/persistence/schema.js';

export const COST_CODE_RECORD_TYPE = 'cost_code';

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

const ownerPolicies = () => [
  pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: 'pm_app',
    using: own,
    withCheck: own,
  }),
];

const withinAmount = (column: unknown) =>
  sql`${column} between 0 and ${sql.raw(String(BUDGET_AMOUNT_MAX))}`;

const ownerColumns = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

/** One row for a company's budget of a project: the currency every amount of it is in. */
export const costBudget = pgTable(
  'cost_budget',
  {
    ...ownerColumns(),
    currency: text('currency').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'cost_budget_pk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId],
    }),
    foreignKey({
      name: 'cost_budget_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'cost_budget_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('cost_budget_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    ...ownerPolicies(),
  ],
).enableRLS();

export const costCode = pgTable(
  'cost_code',
  {
    id: uuid('id').primaryKey(),
    ...ownerColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    budgetMinor: bigint('budget_minor', { mode: 'bigint' }).notNull(),
    forecastMinor: bigint('forecast_minor', { mode: 'bigint' }),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('cost_code_code_uq').on(table.tenantId, table.projectId, table.ownerOrgId, table.code),
    unique('cost_code_owner_uq').on(table.tenantId, table.projectId, table.id, table.ownerOrgId),
    foreignKey({
      name: 'cost_code_budget_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId],
      foreignColumns: [costBudget.tenantId, costBudget.projectId, costBudget.ownerOrgId],
    }).onDelete('restrict'),
    check('cost_code_code_valid', sql`${table.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,23}$'`),
    check('cost_code_budget_valid', withinAmount(table.budgetMinor)),
    check('cost_code_forecast_valid', withinAmount(table.forecastMinor)),
    ...ownerPolicies(),
  ],
).enableRLS();

/** What of a contract the company placed as employer is committed on one cost code. */
export const commitmentAllocation = pgTable(
  'commitment_allocation',
  {
    costCodeId: uuid('cost_code_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    ...ownerColumns(),
    /** Zero once the contract is taken off the code: rows are not deleted. */
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'commitment_allocation_pk',
      columns: [table.costCodeId, table.contractId],
    }),
    index('commitment_allocation_owner_idx').on(table.tenantId, table.projectId, table.ownerOrgId),
    foreignKey({
      name: 'commitment_allocation_code_fk',
      columns: [table.tenantId, table.projectId, table.costCodeId, table.ownerOrgId],
      foreignColumns: [costCode.tenantId, costCode.projectId, costCode.id, costCode.ownerOrgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'commitment_allocation_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    check('commitment_allocation_amount_valid', withinAmount(table.amountMinor)),
    ...ownerPolicies(),
  ],
).enableRLS();

/**
 * The risk register (`docs/design/commercial.md`). `risk` is GRT: its company, and the companies
 * it shares the risk with, which hold a `copy` grant and so read only. `risk_cost` is PRV: the
 * owning company alone, so sharing a risk can never share its cost.
 */
import { RISK_CATEGORIES, RISK_SCALE_MAX, RISK_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtCopyReadsOnlyPolicies, grtPolicies } from '../../../platform/grants/grt-table.js';

export const RISK_RECORD_TYPE = 'risk';

const level = (name: string, column: unknown) =>
  check(name, sql`${column} between 1 and ${sql.raw(String(RISK_SCALE_MAX))}`);

export const risk = pgTable(
  'risk',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** Counts per owning company, so a number tells nothing of another company's register. */
    riskNo: integer('risk_no').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull(),
    probability: integer('probability').notNull(),
    impact: integer('impact').notNull(),
    status: text('status').notNull().default('open'),
    description: text('description'),
    mitigation: text('mitigation'),
    reviewOn: date('review_on'),
    closedOn: date('closed_on'),
    closeNote: text('close_note'),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('risk_number_uq').on(table.tenantId, table.projectId, table.ownerOrgId, table.riskNo),
    unique('risk_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('risk_owner_uq').on(table.tenantId, table.projectId, table.id, table.ownerOrgId),
    foreignKey({
      name: 'risk_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'risk_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('risk_number_positive', sql`${table.riskNo} >= 1`),
    check('risk_category_valid', inList(table.category, RISK_CATEGORIES)),
    check('risk_status_valid', inList(table.status, RISK_STATUSES)),
    level('risk_probability_valid', table.probability),
    level('risk_impact_valid', table.impact),
    check(
      'risk_closed_has_date_and_note',
      sql`(${table.status} = 'closed') = (${table.closedOn} is not null) and (${table.status} = 'closed') = (${table.closeNote} is not null)`,
    ),
    ...grtPolicies(table, RISK_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: RISK_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

export const riskCost = pgTable(
  'risk_cost',
  {
    riskId: uuid('risk_id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    currency: text('currency').notNull(),
    costImpactMinor: bigint('cost_impact_minor', { mode: 'bigint' }).notNull(),
    contingencyMinor: bigint('contingency_minor', { mode: 'bigint' }).notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('risk_cost_owner_idx').on(table.tenantId, table.projectId, table.ownerOrgId),
    foreignKey({
      name: 'risk_cost_risk_fk',
      columns: [table.tenantId, table.projectId, table.riskId, table.ownerOrgId],
      foreignColumns: [risk.tenantId, risk.projectId, risk.id, risk.ownerOrgId],
    }).onDelete('restrict'),
    check(
      'risk_cost_amounts_valid',
      sql`${table.costImpactMinor} between 0 and 9000000000000000 and ${table.contingencyMinor} between 0 and 9000000000000000`,
    ),
    check('risk_cost_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: own,
      withCheck: own,
    }),
  ],
).enableRLS();

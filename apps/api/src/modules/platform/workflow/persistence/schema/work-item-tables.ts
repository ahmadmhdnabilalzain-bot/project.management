import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { conWorkflowStep } from './instance-tables.js';
import { inList, tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import {
  currentPartyOrgId,
  currentProjectId,
  memberOfContract,
  pmApp,
  pmWorkflowDefiner,
  tenantProjectScope,
} from './scope.js';

const workItemColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  /** The organisation the item is private to (PRV). */
  ownerOrgId: uuid('owner_org_id').notNull(),
  ownerUserId: uuid('owner_user_id').notNull(),
  instanceClass: text('instance_class').notNull(),
  instanceId: uuid('instance_id').notNull(),
  stepId: uuid('step_id').notNull(),
  stepKey: text('step_key').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  status: text('status').notNull().default('open'),
  dueAt: timestamp('due_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

type WorkItemColumns = { readonly [K in keyof ReturnType<typeof workItemColumns>]: AnyPgColumn };

const workItemChecks = (prefix: string, table: WorkItemColumns) => [
  check(`${prefix}_status_valid`, inList(table.status, ['open', 'closed', 'cancelled'])),
  check(`${prefix}_closed_has_time`, sql`(${table.status} = 'open') = (${table.closedAt} is null)`),
  // One open item per candidate and step, so opening a step twice cannot double-assign. A
  // reassigned step is handed out again, and the cancelled items stay.
  uniqueIndex(`${prefix}_step_user_uq`)
    .on(table.tenantId, table.stepId, table.ownerUserId)
    .where(sql`${table.status} = 'open'`),
  index(`${prefix}_owner_idx`).on(
    table.tenantId,
    table.ownerOrgId,
    table.ownerUserId,
    table.status,
  ),
  foreignKey({
    name: `${prefix}_project_fk`,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }).onDelete('restrict'),
];

/**
 * PRV rows are private to one organisation. The runtime role can only SELECT, and only its own
 * organisation's items; it holds no INSERT, UPDATE or DELETE grant. Items for other
 * organisations are opened and closed by the two SECURITY DEFINER functions of the migration,
 * which run as `pm_workflow_definer` under the `definer_scope` policy: tenant and project come
 * from the transaction, never from an argument (R10).
 */

export const workItem = pgTable('work_item', workItemColumns(), (table) => [
  ...workItemChecks('work_item', table),
  tenantProjectScope(table),
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
  }),
  pgPolicy('definer_scope', {
    as: 'permissive',
    for: 'all',
    to: pmWorkflowDefiner,
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  }),
]).enableRLS();

export const conWorkItem = pgTable(
  'con_work_item',
  { ...workItemColumns(), contractId: uuid('contract_id').notNull() },
  (table) => [
    ...workItemChecks('con_work_item', table),
    foreignKey({
      name: 'con_work_item_step_fk',
      columns: [table.tenantId, table.stepId, table.instanceId, table.contractId],
      foreignColumns: [
        conWorkflowStep.tenantId,
        conWorkflowStep.id,
        conWorkflowStep.instanceId,
        conWorkflowStep.contractId,
      ],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    // CON: the caller must be on the contract and the item must be its own.
    pgPolicy('con_contract_party', {
      as: 'restrictive',
      for: 'select',
      to: pmApp,
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${memberOfContract(table)}`,
    }),
    pgPolicy('definer_scope', {
      as: 'permissive',
      for: 'all',
      to: pmWorkflowDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

import { WORKFLOW_RECORD_CLASSES, WORKFLOW_TIMER_KINDS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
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
import { inList, tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import {
  currentPartyOrgId,
  currentProjectId,
  memberOfContract,
  pmApp,
  pmTimer,
  pmWorkflowDefiner,
  tenantProjectScope,
} from './scope.js';

/**
 * Timers are rows, not in-memory jobs (ADR-0014 D4), so a restart loses nothing and a tick is
 * idempotent. Table class WSH: a timer holds ids, a kind and a date, never an amount.
 *
 * `instance_class` and `instance_id` point at the step's instance family (a soft reference: the
 * step lives in one of three tables, so no single foreign key can name it; the service writes
 * both together and the integration tests cover the link). `party_org_id` and `participant_id`
 * are the scope the tick runs under when it fires the timer, so a CON or GRT instance is read
 * through its own class policy and the tick needs no SECURITY DEFINER function (R10). A timer
 * whose scope has lost access to the instance fails closed.
 */
export const workflowTimer = pgTable(
  'workflow_timer',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    instanceClass: text('instance_class').notNull(),
    instanceId: uuid('instance_id').notNull(),
    stepId: uuid('step_id').notNull(),
    kind: text('kind').notNull(),
    level: integer('level').notNull().default(0),
    fireAt: timestamp('fire_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('pending'),
    partyOrgId: uuid('party_org_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    firedAt: timestamp('fired_at', { withTimezone: true }),
    /** Failed tries of the tick since the timer was scheduled or last retried. */
    attempts: integer('attempts').notNull().default(0),
    /** After a failure the tick leaves the timer alone until this moment. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    /** A code or error class, never a message. */
    lastErrorCode: text('last_error_code'),
    rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('workflow_timer_class_valid', inList(table.instanceClass, WORKFLOW_RECORD_CLASSES)),
    check('workflow_timer_kind_valid', inList(table.kind, WORKFLOW_TIMER_KINDS)),
    check(
      'workflow_timer_status_valid',
      inList(table.status, ['pending', 'fired', 'cancelled', 'failed']),
    ),
    check('workflow_timer_level_valid', sql`${table.level} >= 0`),
    check('workflow_timer_attempts_valid', sql`${table.attempts} >= 0`),
    // One timer per step, kind and level: replanning can never double-schedule.
    unique('workflow_timer_step_kind_level_uq').on(
      table.tenantId,
      table.stepId,
      table.kind,
      table.level,
    ),
    // The tick's query: due, pending timers in fire order.
    index('workflow_timer_due_idx')
      .on(table.fireAt)
      .where(sql`${table.status} = 'pending'`),
    foreignKey({
      name: 'workflow_timer_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    // The tick role finds due timers across tenants; it can read nothing else and write nothing (D4).
    pgPolicy('timer_due_for_tick', {
      as: 'permissive',
      for: 'select',
      to: pmTimer,
      using: sql`${table.status} = 'pending' and ${table.fireAt} <= now()`,
    }),
  ],
).enableRLS();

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
  // One item per candidate and step, so opening a step twice cannot double-assign.
  unique(`${prefix}_step_user_uq`).on(table.tenantId, table.stepId, table.ownerUserId),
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

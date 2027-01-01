import { WORKFLOW_TIMER_KINDS } from '@pm/contracts';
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
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { currentParticipantId } from '../../../../../platform/database/schema/current-scope.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import {
  conWorkflowInstance,
  conWorkflowStep,
  grtWorkflowInstance,
  grtWorkflowStep,
  workflowInstance,
  workflowStep,
} from './instance-tables.js';
import { TIMER_ERROR_CODES } from '../timer-error-codes.js';
import {
  conClassPolicy,
  currentPartyOrgId,
  grtClassPolicy,
  pmApp,
  pmTimer,
  tenantProjectScope,
} from './scope.js';
import { grtCopyReadsOnlyPolicies } from '../../../../../platform/grants/grt-table.js';

/**
 * Timers are rows, not in-memory jobs (ADR-0014 D4), so a restart loses nothing and a tick is
 * idempotent. One family per record class, like steps (rule R9): `workflow_timer` (WSH),
 * `grt_workflow_timer` (GRT) and `con_workflow_timer` (CON), so a timer's deadline and ids are
 * readable exactly by whoever can read its instance. A timer holds ids, a kind and a date, never
 * an amount.
 *
 * `party_org_id` and `participant_id` are the scope the tick runs under when it fires the timer,
 * so the instance is read through its own class policy and the tick needs no SECURITY DEFINER
 * function (R10). A timer whose scope has lost access to the instance fails closed.
 */
const timerColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  instanceId: uuid('instance_id').notNull(),
  /** The instance's, so the tick can leave out a switched-off module. Set by the database. */
  recordType: text('record_type').notNull(),
  stepId: uuid('step_id').notNull(),
  kind: text('kind').notNull(),
  level: integer('level').notNull().default(0),
  fireAt: timestamp('fire_at', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('pending'),
  partyOrgId: uuid('party_org_id').notNull(),
  participantId: uuid('participant_id').notNull(),
  firedAt: timestamp('fired_at', { withTimezone: true }),
  rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

type TimerColumns = { readonly [K in keyof ReturnType<typeof timerColumns>]: AnyPgColumn };

/**
 * `classKey` is what a writer must be able to see to write a timer at all (the record or the
 * contract; the project is common to all). It is part of the one-timer key, so that a timer written
 * under a hidden step id is accepted exactly like one under a random id.
 */
const timerConstraints = (prefix: string, table: TimerColumns, classKey: AnyPgColumn[] = []) => [
  check(`${prefix}_kind_valid`, inList(table.kind, WORKFLOW_TIMER_KINDS)),
  check(
    `${prefix}_status_valid`,
    inList(table.status, ['pending', 'paused', 'fired', 'cancelled']),
  ),
  check(`${prefix}_level_valid`, sql`${table.level} >= 0`),
  // One live timer per step, kind and level: replanning can never double-schedule. A cancelled
  // one stays, as the record of what was planned before a clock stopped.
  uniqueIndex(`${prefix}_step_kind_level_uq`)
    .on(table.tenantId, table.projectId, ...classKey, table.stepId, table.kind, table.level)
    .where(sql`${table.status} <> 'cancelled'`),
  // The tick's query: pending timers in fire order, a switched-off record type left out.
  index(`${prefix}_due_idx`)
    .on(table.fireAt, table.recordType)
    .where(sql`${table.status} = 'pending'`),
  foreignKey({
    name: `${prefix}_project_fk`,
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
];

export const workflowTimer = pgTable('workflow_timer', timerColumns(), (table) => [
  foreignKey({
    name: 'workflow_timer_instance_fk',
    columns: [table.tenantId, table.projectId, table.instanceId],
    foreignColumns: [workflowInstance.tenantId, workflowInstance.projectId, workflowInstance.id],
  }).onDelete('restrict'),
  foreignKey({
    name: 'workflow_timer_step_fk',
    columns: [table.tenantId, table.stepId, table.instanceId],
    foreignColumns: [workflowStep.tenantId, workflowStep.id, workflowStep.instanceId],
  }).onDelete('restrict'),
  ...timerConstraints('workflow_timer', table),
]).enableRLS();

export const grtWorkflowTimer = pgTable(
  'grt_workflow_timer',
  {
    ...timerColumns(),
    recordId: uuid('record_id').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'grt_workflow_timer_instance_fk',
      columns: [
        table.tenantId,
        table.projectId,
        table.instanceId,
        table.recordType,
        table.recordId,
      ],
      foreignColumns: [
        grtWorkflowInstance.tenantId,
        grtWorkflowInstance.projectId,
        grtWorkflowInstance.id,
        grtWorkflowInstance.recordType,
        grtWorkflowInstance.recordId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'grt_workflow_timer_step_fk',
      columns: [table.tenantId, table.stepId, table.instanceId, table.recordType, table.recordId],
      foreignColumns: [
        grtWorkflowStep.tenantId,
        grtWorkflowStep.id,
        grtWorkflowStep.instanceId,
        grtWorkflowStep.recordType,
        grtWorkflowStep.recordId,
      ],
    }).onDelete('restrict'),
    ...timerConstraints('grt_workflow_timer', table, [table.recordType, table.recordId]),
    grtClassPolicy(table),
    ...grtCopyReadsOnlyPolicies(table, { type: table.recordType, id: table.recordId }),
  ],
).enableRLS();

export const conWorkflowTimer = pgTable(
  'con_workflow_timer',
  { ...timerColumns(), contractId: uuid('contract_id').notNull() },
  (table) => [
    foreignKey({
      name: 'con_workflow_timer_instance_fk',
      columns: [table.tenantId, table.projectId, table.instanceId, table.contractId],
      foreignColumns: [
        conWorkflowInstance.tenantId,
        conWorkflowInstance.projectId,
        conWorkflowInstance.id,
        conWorkflowInstance.contractId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'con_workflow_timer_step_fk',
      columns: [table.tenantId, table.stepId, table.instanceId, table.contractId],
      foreignColumns: [
        conWorkflowStep.tenantId,
        conWorkflowStep.id,
        conWorkflowStep.instanceId,
        conWorkflowStep.contractId,
      ],
    }).onDelete('restrict'),
    ...timerConstraints('con_workflow_timer', table, [table.contractId]),
    conClassPolicy(table),
  ],
).enableRLS();

/**
 * What the tick remembers about a timer that did not fire. Kept apart from the timer so that the
 * timer's own scope can still defer and park it after it loses sight of the instance. It holds no
 * deadline, no instance or step id and no text. The database creates the row with its timer and
 * removes it with it (triggers, no single foreign key can name the three timer tables).
 *
 * Table class WSH with one restrictive policy: only the organisation AND participant that
 * scheduled the timer touch the row, so nobody else can postpone or park it. Even they write only
 * the error code and read only ids: a trigger counts, delays and parks, because a count or a time
 * would tell a scope that lost sight of the timer when it fell due.
 */
export const workflowTimerAttempt = pgTable(
  'workflow_timer_attempt',
  {
    timerId: uuid('timer_id').notNull(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    partyOrgId: uuid('party_org_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    attempts: integer('attempts').notNull().default(0),
    /** Empty until the first failure; after it, the tick leaves the timer alone until then. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    parkedAt: timestamp('parked_at', { withTimezone: true }),
    /** The tries that failed for another cause than lost access. Only these park a timer. */
    errorAttempts: integer('error_attempts').notNull().default(0),
    /** The transaction whose try reached a limit, so that exactly that try alerts. */
    limitCrossedBy: bigint('limit_crossed_by', { mode: 'number' }),
    /** Set when a try found the timer's scope unable to see the instance, and never cleared. */
    accessLostAt: timestamp('access_lost_at', { withTimezone: true }),
    /** One of a closed list: never a message. */
    lastErrorCode: text('last_error_code'),
  },
  (table) => [
    primaryKey({
      name: 'workflow_timer_attempt_pk',
      columns: [table.tenantId, table.participantId, table.timerId],
    }),
    check('workflow_timer_attempt_attempts_valid', sql`${table.attempts} >= 0`),
    check(
      'workflow_timer_attempt_error_code_valid',
      sql`${table.lastErrorCode} is null or ${inList(table.lastErrorCode, TIMER_ERROR_CODES)}`,
    ),
    index('workflow_timer_attempt_retry_idx')
      .on(table.nextAttemptAt)
      .where(sql`${table.nextAttemptAt} is not null and ${table.parkedAt} is null`),
    foreignKey({
      name: 'workflow_timer_attempt_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    pgPolicy('timer_own_scope', {
      as: 'restrictive',
      for: 'all',
      to: pmApp,
      using: sql`${table.partyOrgId} = ${currentPartyOrgId} and ${table.participantId} = ${currentParticipantId}`,
      withCheck: sql`${table.partyOrgId} = ${currentPartyOrgId} and ${table.participantId} = ${currentParticipantId}`,
    }),
    // The tick reads ids and retry times only, to order its queue.
    pgPolicy('timer_attempt_for_tick', {
      as: 'permissive',
      for: 'select',
      to: pmTimer,
      using: sql`true`,
    }),
  ],
).enableRLS();

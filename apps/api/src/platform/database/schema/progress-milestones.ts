import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { projectScopePolicy } from './progress-scope.js';
import { wbsNodes } from './project-structure.js';
import { projects } from './projects.js';

const inList = (column: unknown, values: readonly string[]) =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`;

/**
 * A dated point of the project (design §4.4), class WSH. The kind `payment` is a flag only: no
 * amount of money exists in this module.
 */
export const milestone = pgTable(
  'milestone',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    code: text('code').notNull(),
    kind: text('kind').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    stageKey: text('stage_key'),
    plannedDate: date('planned_date').notNull(),
    forecastDate: date('forecast_date'),
    certifiedDate: date('certified_date'),
    certifiedBy: uuid('certified_by'),
    certifiedAt: timestamp('certified_at', { withTimezone: true }),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'milestone_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    uniqueIndex('milestone_scope_uq').on(table.tenantId, table.projectId, table.id),
    uniqueIndex('milestone_code_uq').on(table.tenantId, table.projectId, table.code),
    uniqueIndex('milestone_handover_uq')
      .on(table.tenantId, table.projectId)
      .where(sql`${table.kind} = 'handover'`),
    check('milestone_kind', inList(table.kind, ['contractual', 'payment', 'stage', 'handover'])),
    check(
      'milestone_stage',
      inList(table.stageKey, [
        'mobilisation',
        'construction',
        'testing_commissioning',
        'authority_completion',
        'handover',
      ]),
    ),
    check(
      'milestone_certified',
      sql`num_nulls(${table.certifiedDate}, ${table.certifiedBy}, ${table.certifiedAt}) in (0, 3)`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

/** The activities that drive a milestone's forecast. */
export const milestoneActivity = pgTable(
  'milestone_activity',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    milestoneId: uuid('milestone_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'milestone_activity_pk',
      columns: [table.tenantId, table.milestoneId, table.wbsNodeId],
    }),
    foreignKey({
      name: 'milestone_activity_milestone_fk',
      columns: [table.tenantId, table.projectId, table.milestoneId],
      foreignColumns: [milestone.tenantId, milestone.projectId, milestone.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'milestone_activity_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    projectScopePolicy(table),
  ],
).enableRLS();

/**
 * A delay alert (design §4.2), class WSH. One open row per rule and subject. `facts` holds dates
 * and day counts only.
 */
export const progressAlert = pgTable(
  'progress_alert',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    ruleKey: text('rule_key').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    severity: text('severity').notNull(),
    state: text('state').notNull().default('open'),
    responsibleOrgId: uuid('responsible_org_id'),
    facts: jsonb('facts').notNull(),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull(),
    notifiedAt: timestamp('notified_at', { withTimezone: true }).notNull(),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    clearStreak: integer('clear_streak').notNull().default(0),
    lastCleanOn: date('last_clean_on'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'progress_alert_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    uniqueIndex('progress_alert_open_uq')
      .on(table.tenantId, table.projectId, table.ruleKey, table.subjectId)
      .where(sql`${table.state} = 'open'`),
    index('progress_alert_state_idx').on(table.tenantId, table.projectId, table.state),
    check('progress_alert_subject', inList(table.subjectType, ['leaf', 'milestone', 'project'])),
    check('progress_alert_severity', inList(table.severity, ['watch', 'at_risk', 'missed'])),
    check('progress_alert_state', inList(table.state, ['open', 'cleared'])),
    check('progress_alert_facts', sql`pg_column_size(${table.facts}) <= 1024`),
    projectScopePolicy(table),
  ],
).enableRLS();

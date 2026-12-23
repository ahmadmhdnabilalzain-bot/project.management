import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { wbsNodes } from './project-structure.js';
import { users } from './users.js';
import { PPM_FULL, projectScopePolicy } from './progress-scope.js';
import { progressWeightSet } from './progress.js';

/**
 * The baseline programme the plan is read from (design `live-progress-report.md` §8.3). Immutable
 * once `locked_at` is set; so are its items and curve points.
 */
export const baselineProgramme = pgTable(
  'baseline_programme',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').notNull(),
    versionNo: integer('version_no').notNull(),
    weightSetId: uuid('weight_set_id').notNull(),
    programmeSha256: text('programme_sha256'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: uuid('locked_by'),
    /**
     * The working calendar the baseline was locked with, frozen with it (RULINGS §29): the weekend
     * and the days off between its first and last date.
     */
    weekendDays: smallint('weekend_days').array(),
    daysOff: date('days_off').array(),
  },
  (table) => [
    unique('baseline_programme_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('baseline_programme_version_uq').on(table.tenantId, table.projectId, table.versionNo),
    uniqueIndex('baseline_programme_one_original_uq')
      .on(table.tenantId, table.projectId)
      .where(sql`${table.kind} = 'original' and ${table.lockedAt} is not null`),
    foreignKey({
      name: 'baseline_programme_weight_set_fk',
      columns: [table.tenantId, table.projectId, table.weightSetId],
      foreignColumns: [
        progressWeightSet.tenantId,
        progressWeightSet.projectId,
        progressWeightSet.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'baseline_programme_locked_by_fk',
      columns: [table.tenantId, table.lockedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('baseline_programme_kind', sql`${table.kind} in ('original', 'revised')`),
    check('baseline_programme_version', sql`${table.versionNo} >= 1`),
    check(
      'baseline_programme_lock',
      sql`(${table.lockedAt} is null) = (${table.lockedBy} is null)`,
    ),
    check(
      'baseline_programme_calendar_pair',
      sql`(${table.weekendDays} is null) = (${table.daysOff} is null)`,
    ),
    check(
      'baseline_programme_weekend',
      sql`${table.weekendDays} <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(${table.weekendDays}) <= 6`,
    ),
    check(
      'baseline_programme_days_off',
      sql`array_position(${table.daysOff}, null) is null and date '2000-01-01' <= all (${table.daysOff}) and date '2099-12-31' >= all (${table.daysOff})`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

/** Planner-entered cumulative planned progress of a node at a date, linear between points. */
export const plannedCurveOverride = pgTable(
  'planned_curve_override',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    baselineId: uuid('baseline_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    pointDate: date('point_date').notNull(),
    plannedPpm: integer('planned_ppm').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'planned_curve_override_pk',
      columns: [table.tenantId, table.baselineId, table.wbsNodeId, table.pointDate],
    }),
    foreignKey({
      name: 'planned_curve_override_baseline_fk',
      columns: [table.tenantId, table.projectId, table.baselineId],
      foreignColumns: [
        baselineProgramme.tenantId,
        baselineProgramme.projectId,
        baselineProgramme.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'planned_curve_override_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    check(
      'planned_curve_override_ppm',
      sql`${table.plannedPpm} between 0 and ${sql.raw(String(PPM_FULL))}`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

/**
 * A leaf's dates in one baseline. Without a curve of its own the leaf is planned linearly over the
 * working days between them (design §3.3 rule 2).
 */
export const baselineProgrammeItem = pgTable(
  'baseline_programme_item',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    baselineId: uuid('baseline_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    plannedStart: date('planned_start').notNull(),
    plannedFinish: date('planned_finish').notNull(),
    plannedWorkingDays: integer('planned_working_days').notNull(),
    effortMilliHours: bigint('effort_milli_hours', { mode: 'bigint' }),
    totalFloatDays: integer('total_float_days'),
    responsibleOrgId: uuid('responsible_org_id'),
  },
  (table) => [
    primaryKey({
      name: 'baseline_programme_item_pk',
      columns: [table.tenantId, table.baselineId, table.wbsNodeId],
    }),
    foreignKey({
      name: 'baseline_programme_item_baseline_fk',
      columns: [table.tenantId, table.projectId, table.baselineId],
      foreignColumns: [
        baselineProgramme.tenantId,
        baselineProgramme.projectId,
        baselineProgramme.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'baseline_programme_item_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    check('baseline_programme_item_dates', sql`${table.plannedFinish} >= ${table.plannedStart}`),
    // Also keeps out `infinity`, which no plan can be computed from.
    check(
      'baseline_programme_item_range',
      sql`${table.plannedStart} >= date '2000-01-01' and ${table.plannedFinish} <= date '2099-12-31'`,
    ),
    check('baseline_programme_item_working_days', sql`${table.plannedWorkingDays} >= 0`),
    check('baseline_programme_item_effort', sql`${table.effortMilliHours} >= 0`),
    projectScopePolicy(table),
  ],
).enableRLS();

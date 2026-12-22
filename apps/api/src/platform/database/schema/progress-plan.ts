import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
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
 * The baseline programme the plan is read from (design `live-progress-report.md` §8.3). Import,
 * acknowledgement and the leaf-level items are slice M04-3a. Immutable once `locked_at` is set.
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

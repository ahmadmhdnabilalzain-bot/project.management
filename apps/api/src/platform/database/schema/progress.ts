import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from './common.js';
import { BP_FULL, inScope, projectScopePolicy, provisioningDefiner } from './progress-scope.js';
import { wbsNodes } from './project-structure.js';

/**
 * Progress configuration and weights (design `live-progress-report.md` §8.1), class WSH. The claims
 * and decisions are in `progress-ledger.ts`. Progress is site status: **no column holds money**.
 * Percentages are integers: ppm (1,000,000 = 100%) for values, bp (10,000 = 100%) for weights.
 * Triggers, column grants and the append-only rule are in migration M04-2a, not here.
 */

export const PROGRESS_METHODS = [
  'quantity_measured',
  'units_complete',
  'milestone_steps',
  'manual_percent',
] as const;
export type ProgressMethod = (typeof PROGRESS_METHODS)[number];

export const WEIGHT_SET_STATUSES = ['draft', 'active', 'superseded'] as const;
export const WEIGHT_SET_BASES = ['equal', 'manual', 'effort', 'manual_declared'] as const;

/** How one WBS leaf is measured and who is responsible for it. */
export const wbsProgressConfig = pgTable(
  'wbs_progress_config',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    progressMethod: text('progress_method').notNull(),
    uom: text('uom'),
    totalQuantityMilli: bigint('total_quantity_milli', { mode: 'number' }),
    isInspected: boolean('is_inspected').notNull().default(false),
    isSequential: boolean('is_sequential').notNull().default(false),
    plannedStart: date('planned_start'),
    plannedFinish: date('planned_finish'),
    lbsNodeId: uuid('lbs_node_id'),
    discipline: text('discipline'),
    responsibleOrgId: uuid('responsible_org_id'),
    actualStart: date('actual_start'),
    totalFloatDays: integer('total_float_days'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({ name: 'wbs_progress_config_pk', columns: [table.tenantId, table.wbsNodeId] }),
    foreignKey({
      name: 'wbs_progress_config_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    index('wbs_progress_config_org_idx').on(
      table.tenantId,
      table.projectId,
      table.responsibleOrgId,
    ),
    check('wbs_progress_config_method', inList(table.progressMethod, PROGRESS_METHODS)),
    check('wbs_progress_config_dates', sql`${table.plannedFinish} >= ${table.plannedStart}`),
    check(
      'wbs_progress_config_quantity',
      sql`${table.progressMethod} not in ('quantity_measured', 'units_complete') or ${table.totalQuantityMilli} > 0`,
    ),
    check('wbs_progress_config_uom', sql`${table.uom} ~ '^[A-Za-z0-9/%.]{1,16}$'`),
    check('wbs_progress_config_discipline', sql`${table.discipline} ~ '^[a-z0-9_]{1,32}$'`),
    projectScopePolicy(table),
    // The work-package function of the installation commands (RULINGS §3).
    pgPolicy('installation_definer_scope', {
      as: 'permissive',
      for: 'all',
      to: provisioningDefiner,
      using: inScope(table),
      withCheck: inScope(table),
    }),
  ],
).enableRLS();

/** The weighted steps of a `milestone_steps` leaf; the weights of one node sum to 10,000. */
export const progressMethodStep = pgTable(
  'progress_method_step',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    weightBp: integer('weight_bp').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'progress_method_step_pk',
      columns: [table.tenantId, table.wbsNodeId, table.ordinal],
    }),
    foreignKey({
      name: 'progress_method_step_config_fk',
      columns: [table.tenantId, table.wbsNodeId],
      foreignColumns: [wbsProgressConfig.tenantId, wbsProgressConfig.wbsNodeId],
    }).onDelete('restrict'),
    check('progress_method_step_ordinal', sql`${table.ordinal} >= 1`),
    check(
      'progress_method_step_weight',
      sql`${table.weightBp} between 1 and ${sql.raw(String(BP_FULL))}`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

/** A versioned set of weights; at most one active per project, immutable once it leaves draft. */
export const progressWeightSet = pgTable(
  'progress_weight_set',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    versionNo: integer('version_no').notNull(),
    status: text('status').notNull().default('draft'),
    basis: text('basis').notNull(),
    sourceImportId: uuid('source_import_id'),
    treeSha256: text('tree_sha256'),
    activatedBy: uuid('activated_by'),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('progress_weight_set_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('progress_weight_set_version_uq').on(table.tenantId, table.projectId, table.versionNo),
    uniqueIndex('progress_weight_set_one_active_uq')
      .on(table.tenantId, table.projectId)
      .where(sql`${table.status} = 'active'`),
    check('progress_weight_set_status', inList(table.status, WEIGHT_SET_STATUSES)),
    check('progress_weight_set_basis', inList(table.basis, WEIGHT_SET_BASES)),
    check('progress_weight_set_tree_hash', sql`${table.treeSha256} ~ '^[0-9a-f]{64}$'`),
    projectScopePolicy(table),
  ],
).enableRLS();

export const progressWeight = pgTable(
  'progress_weight',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    weightSetId: uuid('weight_set_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    parentNodeId: uuid('parent_node_id'),
    weightBp: integer('weight_bp').notNull(),
    nano: bigint('nano', { mode: 'bigint' }),
  },
  (table) => [
    primaryKey({
      name: 'progress_weight_pk',
      columns: [table.tenantId, table.weightSetId, table.wbsNodeId],
    }),
    foreignKey({
      name: 'progress_weight_set_fk',
      columns: [table.tenantId, table.projectId, table.weightSetId],
      foreignColumns: [
        progressWeightSet.tenantId,
        progressWeightSet.projectId,
        progressWeightSet.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'progress_weight_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    index('progress_weight_parent_idx').on(table.tenantId, table.weightSetId, table.parentNodeId),
    check('progress_weight_bp', sql`${table.weightBp} between 1 and ${sql.raw(String(BP_FULL))}`),
    check('progress_weight_nano', sql`${table.nano} >= 0`),
    projectScopePolicy(table),
  ],
).enableRLS();

import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from './common.js';
import { projectScopePolicy } from './progress-scope.js';
import { projects } from './projects.js';

/**
 * Frozen progress reports (design `live-progress-report.md` §8.5, slice M04-7a), class WSH. The
 * three snapshot tables are written once: the migration refuses any later change to them. **No
 * column holds money.**
 */
export const progressSnapshot = pgTable(
  'progress_snapshot',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    dataDate: date('data_date').notNull(),
    cutoffAt: timestamp('cutoff_at', { withTimezone: true }).notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    weightSetVersion: integer('weight_set_version').notNull(),
    baselineVersion: integer('baseline_version'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The transaction that wrote it: its rows can be added by that transaction only.
    createdTxid: bigint('created_txid', { mode: 'bigint' })
      .notNull()
      .default(sql`txid_current()`),
  },
  (table) => [
    foreignKey({
      name: 'progress_snapshot_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    uniqueIndex('progress_snapshot_scope_uq').on(table.tenantId, table.projectId, table.id),
    check('progress_snapshot_hash', sql`${table.snapshotHash} ~ '^[0-9a-f]{64}$'`),
    projectScopePolicy(table),
  ],
).enableRLS();

const snapshotColumns = () => ({
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
  snapshotId: uuid('snapshot_id').notNull(),
});

export const progressSnapshotNode = pgTable(
  'progress_snapshot_node',
  {
    ...snapshotColumns(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    parentId: uuid('parent_id'),
    path: text('path').notNull(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    weightBp: integer('weight_bp'),
    nano: bigint('nano', { mode: 'bigint' }),
    method: text('method'),
    responsibleOrgId: uuid('responsible_org_id'),
    plannedBp: integer('planned_bp'),
    claimedBp: integer('claimed_bp'),
    certifiedBp: integer('certified_bp'),
  },
  (table) => [
    primaryKey({
      name: 'progress_snapshot_node_pk',
      columns: [table.snapshotId, table.wbsNodeId],
    }),
    foreignKey({
      name: 'progress_snapshot_node_snapshot_fk',
      columns: [table.tenantId, table.projectId, table.snapshotId],
      foreignColumns: [progressSnapshot.tenantId, progressSnapshot.projectId, progressSnapshot.id],
    }).onDelete('restrict'),
    projectScopePolicy(table),
  ],
).enableRLS();

export const progressSnapshotPoint = pgTable(
  'progress_snapshot_point',
  {
    ...snapshotColumns(),
    scopeNodeId: uuid('scope_node_id').notNull(),
    weekEnding: date('week_ending').notNull(),
    plannedBp: integer('planned_bp'),
    claimedBp: integer('claimed_bp'),
    certifiedBp: integer('certified_bp'),
  },
  (table) => [
    primaryKey({
      name: 'progress_snapshot_point_pk',
      columns: [table.snapshotId, table.scopeNodeId, table.weekEnding],
    }),
    foreignKey({
      name: 'progress_snapshot_point_snapshot_fk',
      columns: [table.tenantId, table.projectId, table.snapshotId],
      foreignColumns: [progressSnapshot.tenantId, progressSnapshot.projectId, progressSnapshot.id],
    }).onDelete('restrict'),
    projectScopePolicy(table),
  ],
).enableRLS();

export const progressSnapshotSection = pgTable(
  'progress_snapshot_section',
  {
    ...snapshotColumns(),
    sectionKey: text('section_key').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'progress_snapshot_section_pk',
      columns: [table.snapshotId, table.sectionKey],
    }),
    foreignKey({
      name: 'progress_snapshot_section_snapshot_fk',
      columns: [table.tenantId, table.projectId, table.snapshotId],
      foreignColumns: [progressSnapshot.tenantId, progressSnapshot.projectId, progressSnapshot.id],
    }).onDelete('restrict'),
    check('progress_snapshot_section_size', sql`pg_column_size(${table.payload}) <= 2097152`),
    projectScopePolicy(table),
  ],
).enableRLS();

export const progressReport = pgTable(
  'progress_report',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    number: text('number').notNull(),
    profileKey: text('profile_key').notNull(),
    profileVersion: integer('profile_version').notNull().default(1),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    revisionNo: integer('revision_no').notNull().default(1),
    state: text('state').notNull().default('Frozen'),
    snapshotId: uuid('snapshot_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'progress_report_snapshot_fk',
      columns: [table.tenantId, table.projectId, table.snapshotId],
      foreignColumns: [progressSnapshot.tenantId, progressSnapshot.projectId, progressSnapshot.id],
    }).onDelete('restrict'),
    unique('progress_report_period_uq').on(
      table.tenantId,
      table.projectId,
      table.profileKey,
      table.periodStart,
      table.periodEnd,
      table.revisionNo,
    ),
    uniqueIndex('progress_report_number_uq').on(table.tenantId, table.number),
    check(
      'progress_report_profile',
      inList(table.profileKey, ['generic.developer_monthly', 'dxb.dm.periodic_inspection']),
    ),
    check('progress_report_state', inList(table.state, ['Frozen'])),
    check('progress_report_period', sql`${table.periodStart} <= ${table.periodEnd}`),
    projectScopePolicy(table),
  ],
).enableRLS();

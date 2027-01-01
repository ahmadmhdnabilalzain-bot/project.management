import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { PPM_FULL, projectScopePolicy } from './progress-scope.js';
import { baselineProgramme } from './progress-plan.js';
import { wbsNodes } from './project-structure.js';
import { users } from './users.js';

/** One upload of a programme or weekly curve file, and what reading it found (design §3.1). */
export const baselineImport = pgTable(
  'baseline_import',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('awaiting_file'),
    attachmentId: uuid('attachment_id'),
    /** The hash of the bytes that were checked: a commit reads the same ones or none. */
    fileSha256: text('file_sha256'),
    report: jsonb('report'),
    baselineId: uuid('baseline_id'),
    weightSetId: uuid('weight_set_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'baseline_import_author_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'baseline_import_baseline_fk',
      columns: [table.tenantId, table.projectId, table.baselineId],
      foreignColumns: [
        baselineProgramme.tenantId,
        baselineProgramme.projectId,
        baselineProgramme.id,
      ],
    }).onDelete('restrict'),
    check('baseline_import_kind', sql`${table.kind} in ('programme', 'weekly')`),
    check(
      'baseline_import_status',
      sql`${table.status} in ('awaiting_file', 'valid', 'invalid', 'committed')`,
    ),
    check('baseline_import_hash', sql`${table.fileSha256} ~ '^[0-9a-f]{64}$'`),
    check('baseline_import_report_size', sql`octet_length(${table.report}::text) <= 262144`),
    projectScopePolicy(table),
  ],
).enableRLS();

/** The weekly planned curve of the project or a depth-1 package (design §3.7). */
export const baselineWeekPoint = pgTable(
  'baseline_week_point',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    baselineId: uuid('baseline_id').notNull(),
    scopeNodeId: uuid('scope_node_id').notNull(),
    weekEnding: date('week_ending').notNull(),
    plannedPpm: integer('planned_ppm').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'baseline_week_point_pk',
      columns: [table.tenantId, table.baselineId, table.scopeNodeId, table.weekEnding],
    }),
    foreignKey({
      name: 'baseline_week_point_baseline_fk',
      columns: [table.tenantId, table.projectId, table.baselineId],
      foreignColumns: [
        baselineProgramme.tenantId,
        baselineProgramme.projectId,
        baselineProgramme.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'baseline_week_point_node_fk',
      columns: [table.tenantId, table.projectId, table.scopeNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    check(
      'baseline_week_point_ppm',
      sql`${table.plannedPpm} between 0 and ${sql.raw(String(PPM_FULL))}`,
    ),
    check(
      'baseline_week_point_date',
      sql`${table.weekEnding} between date '2000-01-01' and date '2099-12-31'`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

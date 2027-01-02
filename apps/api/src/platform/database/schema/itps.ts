import { ITP_POINT_TYPES, ITP_STATUSES, type ItpChecklistItem } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { wbsNodes } from './project-structure.js';
import { projects } from './projects.js';

/**
 * Inspection and test plans (design `docs/design/04-itp.md` §2). Class WSH: the database holds
 * tenant and project, and the module narrows by company.
 */
const instant = (name: string) => timestamp(name, { withTimezone: true });

const tenantProjectScope = (table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}) =>
  pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });

export const itp = pgTable(
  'itp',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    status: text('status').notNull().default('draft'),
    title: text('title').notNull(),
    disciplineCode: text('discipline_code').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    specClause: text('spec_clause'),
    lang: text('lang').notNull(),
    /** The contractor that writes the plan. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The consultant it was sent to; kept when it is returned. */
    reviewerOrgId: uuid('reviewer_org_id'),
    workflowInstanceId: uuid('workflow_instance_id'),
    /** The first time it left its writer: from then on the consultants read it. */
    submittedAt: instant('submitted_at'),
    approvedAt: instant('approved_at'),
    activatedAt: instant('activated_at'),
    closedAt: instant('closed_at'),
    returnReason: text('return_reason'),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('itp_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('itp_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('itp_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('itp_node_idx').on(table.tenantId, table.projectId, table.wbsNodeId, table.status),
    foreignKey({
      name: 'itp_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'itp_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    ...(
      [
        ['itp_owner_fk', table.ownerOrgId],
        ['itp_reviewer_fk', table.reviewerOrgId],
      ] as const
    ).map(([name, column]) =>
      foreignKey({
        name,
        columns: [table.tenantId, column],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
    ),
    ...actorForeignKeys(table, 'itp'),
    check('itp_status_valid', inList(table.status, ITP_STATUSES)),
    check('itp_lang_valid', inList(table.lang, ['en', 'ar'])),
    check('itp_discipline_code_valid', sql`${table.disciplineCode} ~ '^[A-Z0-9_-]{1,32}$'`),
    check('itp_title_present', sql`length(btrim(${table.title})) > 0`),
    check(
      'itp_sent_complete',
      sql`${table.status} = 'draft' or (${table.submittedAt} is not null and ${table.reviewerOrgId} is not null)`,
    ),
    tenantProjectScope(table),
  ],
);

export const itpPoints = pgTable(
  'itp_points',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    itpId: uuid('itp_id').notNull(),
    stepNo: smallint('step_no').notNull(),
    pointType: text('point_type').notNull(),
    title: text('title').notNull(),
    criteria: text('criteria'),
    noticeHours: smallint('notice_hours').notNull(),
    checklist: jsonb('checklist').$type<readonly ItpChecklistItem[]>().notNull(),
  },
  (table) => [
    unique('itp_points_step_uq').on(table.tenantId, table.itpId, table.stepNo),
    unique('itp_points_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: 'itp_points_itp_fk',
      columns: [table.tenantId, table.projectId, table.itpId],
      foreignColumns: [itp.tenantId, itp.projectId, itp.id],
    }).onDelete('restrict'),
    check('itp_points_type_valid', inList(table.pointType, ITP_POINT_TYPES)),
    check('itp_points_step_positive', sql`${table.stepNo} > 0`),
    check('itp_points_notice_not_negative', sql`${table.noticeHours} >= 0`),
    tenantProjectScope(table),
  ],
);

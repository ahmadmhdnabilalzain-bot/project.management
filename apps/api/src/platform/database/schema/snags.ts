import { SNAG_CRITICALITIES, SNAG_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  date,
  foreignKey,
  index,
  integer,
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
import { locationNodes } from './project-structure.js';
import { projects } from './projects.js';

/**
 * Snags (design `docs/design/04-quality.md` §2.8). Class WSH: the database holds tenant and
 * project, and the module narrows by company. Where a snag sits on a drawing is the pin
 * register's alone.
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

export const snagLists = pgTable(
  'snag_lists',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    scopeLocationNodeId: uuid('scope_location_node_id').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    unique('snag_lists_scope_uq').on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: 'snag_lists_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'snag_lists_location_fk',
      columns: [table.tenantId, table.projectId, table.scopeLocationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    ...actorForeignKeys(table, 'snag_lists'),
    tenantProjectScope(table),
  ],
);

export const snags = pgTable(
  'snags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    snagListId: uuid('snag_list_id').notNull(),
    ref: text('ref').notNull(),
    status: text('status').notNull().default('open'),
    title: text('title').notNull(),
    description: text('description'),
    lang: text('lang').notNull(),
    locationNodeId: uuid('location_node_id').notNull(),
    disciplineCode: text('discipline_code').notNull(),
    priority: smallint('priority').notNull(),
    criticality: text('criticality').notNull().default('normal'),
    dueOn: date('due_on'),
    ownerOrgId: uuid('owner_org_id').notNull(),
    loggedAt: instant('logged_at').notNull(),
    /** The company whose work it is, and the one that puts it right. */
    assignedOrgId: uuid('assigned_org_id'),
    fixingOrgId: uuid('fixing_org_id'),
    /** The contractor that assigned it and verifies the repair. */
    checkerOrgId: uuid('checker_org_id'),
    /** A proof of repair is a photo added after this. */
    assignedAt: instant('assigned_at'),
    rectifiedAt: instant('rectified_at'),
    verifiedAt: instant('verified_at'),
    acceptedAt: instant('accepted_at'),
    waivedBy: uuid('waived_by'),
    waivedAt: timestamp('waived_at', { withTimezone: true }),
    waivedReason: text('waived_reason'),
    workflowInstanceId: uuid('workflow_instance_id'),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
    createdAt: instant('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    unique('snags_ref_uq').on(table.tenantId, table.projectId, table.ref),
    unique('snags_scope_uq').on(table.tenantId, table.projectId, table.id),
    index('snags_page_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('snags_list_idx').on(table.tenantId, table.projectId, table.snagListId, table.status),
    index('snags_assigned_idx').on(
      table.tenantId,
      table.projectId,
      table.assignedOrgId,
      table.status,
    ),
    check('snags_status_valid', inList(table.status, SNAG_STATUSES)),
    check('snags_criticality_valid', inList(table.criticality, SNAG_CRITICALITIES)),
    check('snags_priority_valid', sql`${table.priority} between 1 and 3`),
    check('snags_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check(
      'snags_assigned_whole',
      sql`(${table.status} in ('open', 'waived')) or ${table.fixingOrgId} is not null`,
    ),
    check(
      'snags_waived_whole',
      sql`(${table.status} = 'waived') = (${table.waivedBy} is not null) and (${table.waivedBy} is null) = (${table.waivedAt} is null) and (${table.waivedBy} is null) = (${table.waivedReason} is null)`,
    ),
    foreignKey({
      name: 'snags_list_fk',
      columns: [table.tenantId, table.projectId, table.snagListId],
      foreignColumns: [snagLists.tenantId, snagLists.projectId, snagLists.id],
    }),
    foreignKey({
      name: 'snags_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    foreignKey({
      name: 'snags_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    ...actorForeignKeys(table, 'snags'),
    tenantProjectScope(table),
  ],
);

/** Append only: the burn-down reads it. */
export const snagStatusHistory = pgTable(
  'snag_status_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    snagId: uuid('snag_id').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    at: instant('at').notNull(),
    byUser: uuid('by_user').notNull(),
    comment: text('comment'),
  },
  (table) => [
    index('snag_status_history_snag_idx').on(table.tenantId, table.snagId, table.at),
    foreignKey({
      name: 'snag_status_history_snag_fk',
      columns: [table.tenantId, table.projectId, table.snagId],
      foreignColumns: [snags.tenantId, snags.projectId, snags.id],
    }),
    tenantProjectScope(table),
  ],
);

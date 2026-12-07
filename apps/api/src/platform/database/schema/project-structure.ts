import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

/**
 * Per-project work breakdown (WBS) and location breakdown (LBS) trees
 * (spec 01 §4.3, spec 03 §4.3).
 *
 * Tree representation: adjacency (`parent_id`) plus a materialised path of
 * codes, e.g. `/site1/b1/l3`, maintained by the project-structure service.
 * Prefix queries (`starts_with(path, '/site1/b1/')`) use the `text_pattern_ops` index.
 * `ltree` was considered and rejected; see docs/development.md "Project
 * structure".
 *
 * Integrity:
 * - the parent must be in the same tenant and project: composite self FK on
 *   (tenant_id, project_id, parent_id);
 * - the path is unique per project among live nodes, which also makes a code
 *   unique among live siblings (the path is the parent's path plus the code);
 * - a node cannot sit under a type the nesting rules forbid, and a tree cannot
 *   contain a cycle: both need the parent row and are enforced by the service
 *   in one transaction under a per-project advisory lock, and covered by tests;
 * - the project must be in the same tenant: composite FK on (tenant_id, project_id)
 *   to `projects (tenant_id, id)`, so a node can never name another tenant's
 *   project even if a caller skips the service's own check;
 * - codes are upper-case ASCII (the service and the contract normalise them), so
 *   `b1` and `B1` are one code and sibling uniqueness is case-insensitive.
 *
 * Archiving sets `deleted_at` (spec 01 §4.1 soft delete). Archived nodes leave
 * every index that serves reads, so their codes can be reused.
 */
const MAX_NAME_LENGTH = 200;

const NODE_PATH_REGEX = '^(/[A-Z0-9][A-Z0-9.-]{0,31}){1,32}$';
const NODE_CODE_REGEX = '^[A-Z0-9][A-Z0-9.-]{0,31}$';

function treeColumns() {
  return {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    /** Null for a root of the tree. */
    parentId: uuid('parent_id'),
    nodeType: text('node_type').notNull(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** `/` + codes from the root, joined by `/`. Maintained by the service, never by clients. */
    path: text('path').notNull(),
    /** 0 for a root. Equals the number of path segments minus one. */
    depth: integer('depth').notNull(),
    /** Provenance: composite foreign keys to `users (tenant_id, id)` are declared on each table. */
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Soft archive (spec 01 §4.1). Null while the node is live. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * Optimistic-concurrency counter (docs/api/conventions.md section 5): starts at 1 and
     * grows by exactly 1 on every committed UPDATE. The `bump_row_version` trigger
     * does the increment, so no repository can forget it; the service only compares.
     */
    rowVersion: integer('row_version').notNull().default(1),
  };
}

/** WBS nodes: spec 03 `node_type` project, package or activity. */
export const wbsNodes = pgTable(
  'wbs_nodes',
  {
    ...treeColumns(),
    /**
     * Cost classification, owned by spec 07 (`cost_code`). The table does not
     * exist yet, so this column has NO foreign key; the migration that creates
     * `cost_codes` adds it (glossary C-2).
     */
    costCodeId: uuid('cost_code_id'),
  },
  (table) => [
    foreignKey({
      name: 'wbs_nodes_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'wbs_nodes_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'wbs_nodes_updated_by_fk',
      columns: [table.tenantId, table.updatedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'wbs_nodes_parent_same_project_fk',
      columns: [table.tenantId, table.projectId, table.parentId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }).onDelete('restrict'),
    unique('wbs_nodes_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    uniqueIndex('wbs_nodes_project_path_live_uq')
      .on(table.projectId, table.path.op('text_pattern_ops'))
      .where(sql`${table.deletedAt} is null`),
    uniqueIndex('wbs_nodes_project_root_live_uq')
      .on(table.projectId)
      .where(sql`${table.parentId} is null and ${table.deletedAt} is null`),
    index('wbs_nodes_children_idx').on(
      table.projectId,
      table.parentId,
      table.sortOrder,
      table.code,
    ),
    check('wbs_nodes_type_valid', sql`${table.nodeType} in ('project', 'package', 'activity')`),
    check(
      'wbs_nodes_root_is_project',
      sql`(${table.parentId} is null) = (${table.nodeType} = 'project')`,
    ),
    check('wbs_nodes_code_valid', sql`${table.code} ~ ${sql.raw(`'${NODE_CODE_REGEX}'`)}`),
    check('wbs_nodes_path_valid', sql`${table.path} ~ ${sql.raw(`'${NODE_PATH_REGEX}'`)}`),
    check(
      'wbs_nodes_path_ends_with_code',
      sql`right(${table.path}, length(${table.code}) + 1) = '/' || ${table.code}`,
    ),
    check(
      'wbs_nodes_depth_matches_parent',
      sql`(${table.parentId} is null) = (${table.depth} = 0)`,
    ),
    check('wbs_nodes_not_own_parent', sql`${table.parentId} is distinct from ${table.id}`),
    check(
      'wbs_nodes_name_not_blank',
      sql`length(btrim(${table.nameEn})) > 0 and length(${table.nameEn}) <= ${sql.raw(String(MAX_NAME_LENGTH))}`,
    ),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

/** LBS nodes: spec 01 `lbs_node` level type plot, zone, building, floor or unit. */
export const locationNodes = pgTable('location_nodes', treeColumns(), (table) => [
  foreignKey({
    name: 'location_nodes_created_by_fk',
    columns: [table.tenantId, table.createdBy],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('restrict'),
  foreignKey({
    name: 'location_nodes_updated_by_fk',
    columns: [table.tenantId, table.updatedBy],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('restrict'),
  foreignKey({
    name: 'location_nodes_project_fk',
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }).onDelete('restrict'),
  foreignKey({
    name: 'location_nodes_parent_same_project_fk',
    columns: [table.tenantId, table.projectId, table.parentId],
    foreignColumns: [table.tenantId, table.projectId, table.id],
  }).onDelete('restrict'),
  unique('location_nodes_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
  uniqueIndex('location_nodes_project_path_live_uq')
    .on(table.projectId, table.path.op('text_pattern_ops'))
    .where(sql`${table.deletedAt} is null`),
  index('location_nodes_children_idx').on(
    table.projectId,
    table.parentId,
    table.sortOrder,
    table.code,
  ),
  check(
    'location_nodes_type_valid',
    sql`${table.nodeType} in ('plot', 'zone', 'building', 'floor', 'unit')`,
  ),
  check(
    'location_nodes_root_type_valid',
    sql`${table.parentId} is not null or ${table.nodeType} in ('plot', 'zone', 'building')`,
  ),
  check('location_nodes_code_valid', sql`${table.code} ~ ${sql.raw(`'${NODE_CODE_REGEX}'`)}`),
  check('location_nodes_path_valid', sql`${table.path} ~ ${sql.raw(`'${NODE_PATH_REGEX}'`)}`),
  check(
    'location_nodes_path_ends_with_code',
    sql`right(${table.path}, length(${table.code}) + 1) = '/' || ${table.code}`,
  ),
  check(
    'location_nodes_depth_matches_parent',
    sql`(${table.parentId} is null) = (${table.depth} = 0)`,
  ),
  check('location_nodes_not_own_parent', sql`${table.parentId} is distinct from ${table.id}`),
  check(
    'location_nodes_name_not_blank',
    sql`length(btrim(${table.nameEn})) > 0 and length(${table.nameEn}) <= ${sql.raw(String(MAX_NAME_LENGTH))}`,
  ),
  pgPolicy('tenant_isolation', {
    for: 'all',
    using: sql`${table.tenantId} = ${currentTenantId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId}`,
  }),
]).enableRLS();

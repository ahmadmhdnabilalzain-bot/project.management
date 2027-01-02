/** One uploaded programme file, what came of it, and what an export needs to write it back. */
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from './current-scope.js';
import { organisations } from './organisations.js';
import { projectScopePolicy } from './progress-scope.js';
import { projects } from './projects.js';
import { users } from './users.js';

export const programmeImport = pgTable(
  'programme_import',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    /** The company that uploaded it: its file holds costs and rates, so it alone reads it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    id: uuid('id').notNull().defaultRandom(),
    format: text('format').notNull(),
    status: text('status').notNull().default('awaiting_file'),
    attachmentId: uuid('attachment_id'),
    report: jsonb('report'),
    /** The file's ids of what was imported, and the dates it had then. Written by the server. */
    mapping: jsonb('mapping'),
    /** SHA-256 of the file that was last applied or refused. */
    fileHash: text('file_hash'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({
      name: 'programme_import_pk',
      columns: [table.tenantId, table.projectId, table.id],
    }),
    foreignKey({
      name: 'programme_import_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'programme_import_author_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('programme_import_format', sql`${table.format} in ('xer', 'xml')`),
    check(
      'programme_import_status',
      sql`${table.status} in ('awaiting_file', 'invalid', 'applied')`,
    ),
    check('programme_import_report_size', sql`octet_length(${table.report}::text) <= 16777216`),
    foreignKey({
      name: 'programme_import_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    projectScopePolicy(table),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();

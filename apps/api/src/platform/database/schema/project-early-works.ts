import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';

/**
 * The early-works mark of a project (tender design section 2.3): enabling works have started, so
 * site, contract and payment records open before the construction stage. One per project,
 * append-only: a mark is never withdrawn.
 */
export const projectEarlyWorks = pgTable(
  'project_early_works',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    evidenceKind: text('evidence_kind').notNull(),
    evidenceId: uuid('evidence_id').notNull(),
    markedBy: uuid('marked_by').notNull(),
    markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'project_early_works_pk', columns: [table.tenantId, table.projectId] }),
    foreignKey({
      name: 'project_early_works_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check(
      'project_early_works_evidence_kind_valid',
      sql`${table.evidenceKind} ~ '^[a-z][a-z_]{1,39}$'`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

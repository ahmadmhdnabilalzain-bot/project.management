import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';

/**
 * Every record number of a project, append-only. The unique index refuses a number that exists in
 * the project, whatever the series, the case, or the pattern or import that produced it. `sequenceValue` and `schemeVersion` (0 is the default
 * pattern) are null for a number brought in from outside.
 */
export const recordNumberIssue = pgTable(
  'record_number_issue',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    series: text('series').notNull(),
    number: text('number').notNull(),
    sequenceValue: bigint('sequence_value', { mode: 'number' }),
    schemeVersion: bigint('scheme_version', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('record_number_issue_number_uq').on(
      table.tenantId,
      table.projectId,
      sql`upper(${table.number})`,
    ),
    foreignKey({
      name: 'record_number_issue_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check('record_number_issue_series_valid', sql`${table.series} ~ '^[A-Z][A-Z0-9]{1,9}$'`),
    check('record_number_issue_number_length', sql`char_length(${table.number}) between 1 and 200`),
    check(
      'record_number_issue_origin_complete',
      sql`(${table.sequenceValue} is null) = (${table.schemeVersion} is null)`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';

/**
 * The number patterns a project set for one record series (spec 02 section 4.2), one row per
 * version and never rewritten, so an auditor can read old, new and reason. The highest version is
 * in force; no row means the default `<SERIES>-<PROJECT>-<SEQ:4>` (version 0). Once a number of
 * the series has been issued, a trigger (migration P-NUM) keeps the sequence scope as it is.
 */
export const recordNumberingScheme = pgTable(
  'record_numbering_scheme',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    series: text('series').notNull(),
    pattern: text('pattern').notNull(),
    sequenceScope: text('sequence_scope').notNull(),
    version: bigint('version', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('record_numbering_scheme_version_uq').on(
      table.tenantId,
      table.projectId,
      table.series,
      table.version,
    ),
    check('record_numbering_scheme_version_positive', sql`${table.version} >= 1`),
    check(
      'record_numbering_scheme_reason_length',
      sql`char_length(${table.reason}) between 1 and 500`,
    ),
    foreignKey({
      name: 'record_numbering_scheme_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check('record_numbering_scheme_series_valid', sql`${table.series} ~ '^[A-Z][A-Z0-9]{1,9}$'`),
    check(
      'record_numbering_scheme_pattern_valid',
      sql`${table.pattern} ~ '^[A-Z0-9_./{}:-]{1,64}$'`,
    ),
    check(
      'record_numbering_scheme_scope_valid',
      sql`${table.sequenceScope} in ('project_type', 'project_type_discipline', 'originator_org')`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

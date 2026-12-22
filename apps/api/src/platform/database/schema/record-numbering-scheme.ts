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
 * The number pattern a project set for one record series (spec 02 section 4.2). No row means the
 * default `<SERIES>-<PROJECT>-<SEQ:4>`. A trigger (migration P-NUM) refuses any write once a
 * number of the series has been issued.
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
    rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('record_numbering_scheme_series_uq').on(table.tenantId, table.projectId, table.series),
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

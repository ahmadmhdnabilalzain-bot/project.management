import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';
import { currentProjectId } from './current-scope.js';
import { projects } from './projects.js';
import { tenants } from './tenants.js';

/** Series code: 2 to 10 upper-case ASCII letters and digits, starting with a letter (`WIR`, `NCR`, `MOM`). */
export const SERIES_CODE_REGEX = '^[A-Z][A-Z0-9]{1,9}$';

/**
 * One gap-free counter per project and record series (spec 01 §4.3: numbers are
 * `<SERIES>-<PROJECT_CODE>-<SEQ>`, per project and type, never reused).
 *
 * Written only by `NumberingService.allocateNumber`, inside the caller's own
 * transaction: the upsert takes this row's lock, so concurrent allocators of one
 * series run one after the other, other series and projects do not wait, and a
 * rolled-back caller leaves the counter where it was (no gap).
 *
 * `next_value` is the value the NEXT allocation returns, so it starts at 2 after
 * the first one. Table class WSH (ADR-0005 Amendment 2): the one PERMISSIVE
 * `tenant_project_scope` policy TO pm_app limits every row to the transaction's
 * tenant AND project, so callers run inside `withScope`. The composite foreign key
 * below ties every row to a project of the same tenant.
 */
export const recordNumberCounter = pgTable(
  'record_number_counter',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    series: text('series').notNull(),
    /** Which counter of the series: '' for the whole project, else the originator or type and discipline. */
    scopeKey: text('scope_key').notNull().default(''),
    nextValue: bigint('next_value', { mode: 'number' }).notNull(),
    /** Optimistic-concurrency column of the common envelope (spec 01 R-5). Bumped on every allocation. */
    rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'record_number_counter_pk',
      columns: [table.tenantId, table.projectId, table.series, table.scopeKey],
    }),
    foreignKey({
      name: 'record_number_counter_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check(
      'record_number_counter_series_valid',
      sql`${table.series} ~ ${sql.raw(`'${SERIES_CODE_REGEX}'`)}`,
    ),
    check('record_number_counter_scope_key_valid', sql`${table.scopeKey} ~ '^[A-Z0-9|]{0,40}$'`),
    check('record_number_counter_next_value_positive', sql`${table.nextValue} >= 2`),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

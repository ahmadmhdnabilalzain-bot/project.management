import { type SQL, sql } from 'drizzle-orm';
import { type AnyPgColumn, integer, pgPolicy, timestamp, uuid } from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';
import { tenants } from './tenants.js';

/** `tenant_id uuid NOT NULL` referencing `tenants`. Every tenant-owned table starts with it. */
export const tenantIdColumn = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' });

/** Spec 01 §4.1 envelope: provenance timestamps, optimistic-concurrency counter and soft delete. */
export const envelopeColumns = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  version: integer('version').notNull().default(1),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

/** Spec 01 §4.1 `created_by` / `updated_by`: the acting user, null for system-made rows. */
export const actorColumns = () => ({
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
});

/** The tenant isolation policy shared by every tenant-owned table (ADR-0005), as in `projects.ts`. */
export const tenantPolicy = (table: { readonly tenantId: AnyPgColumn }) =>
  pgPolicy('tenant_isolation', {
    for: 'all',
    using: sql`${table.tenantId} = ${currentTenantId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId}`,
  });

/** SQL `col IN ('a', 'b')` for a constant value list (never user input). */
export const inList = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`;

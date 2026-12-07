import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';
import { tenants } from './tenants.js';

/** A construction project, hosted by exactly one tenant (ADR-0005). */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Target of same-tenant composite foreign keys (tenant_id, project_id): a plain FK to id
    // alone would let a row of tenant A name tenant B's project, because FK checks bypass RLS.
    unique('projects_tenant_id_id_unique').on(table.tenantId, table.id),
    index('projects_tenant_id_idx').on(table.tenantId),
    check('projects_name_not_blank', sql`length(btrim(${table.name})) > 0`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

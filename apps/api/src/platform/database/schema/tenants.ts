import { sql } from 'drizzle-orm';
import { check, pgPolicy, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';

/**
 * A tenant is a subscribing company account (ADR-0005). Row-level security
 * lets the application role see only its own tenant row; tenants are created
 * by the provisioning process, which connects as the migration owner.
 */
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    check('tenants_name_not_blank', sql`length(btrim(name)) > 0`),
    pgPolicy('tenant_isolation', { for: 'select', using: sql`id = ${currentTenantId}` }),
  ],
).enableRLS();

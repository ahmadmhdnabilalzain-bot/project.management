import { index, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

/**
 * Global login index: which tenants a login identity belongs to (ADR-0005
 * Amendment 1). It exists because sign-in must find an identity's tenants
 * before any tenant is known, and the runtime role never reads across tenants.
 *
 * Deliberately NOT tenant-scoped: no RLS, and no grants to `pm_app`. The
 * runtime role reaches it only through the SECURITY DEFINER functions in
 * migration 0001 (`register_identity_tenant`, `unregister_identity_tenant`,
 * `tenants_for_identity`). It is on the RLS fitness allow-list, with the reason.
 * Holds identifiers only: no names or contact details.
 */
export const identityTenant = pgTable(
  'identity_tenant',
  {
    identityId: uuid('identity_id').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'identity_tenant_pk', columns: [table.identityId, table.tenantId] }),
    index('identity_tenant_tenant_idx').on(table.tenantId),
  ],
);

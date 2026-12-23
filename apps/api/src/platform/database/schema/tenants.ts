import { sql } from 'drizzle-orm';
import { check, pgPolicy, pgRole, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { currentTenantId } from './current-tenant.js';

/** Owns the functions that count tenants (L-059). NOLOGIN; provisioned with the other roles. */
const installationDefiner = pgRole('pm_installation_definer').existing();

/** Owns the operator's first-administrator function. NOLOGIN. */
const provisioningDefiner = pgRole('pm_provisioning_definer').existing();

/** The schema owner, when an operator's command runs as it. */
const operator = pgRole('pm_migrator').existing();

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
    // A count across tenants cannot be tenant-scoped. The role cannot log in, and its functions
    // return no id and no name.
    pgPolicy('installation_count', {
      for: 'select',
      to: installationDefiner,
      using: sql`true`,
    }),
    // Only the tenant the function has bound: it adds the one tenant of the installation.
    pgPolicy('provisioning_create', {
      for: 'insert',
      to: provisioningDefiner,
      withCheck: sql`id = ${currentTenantId}`,
    }),
    // The operator corrects a mistyped company name before anybody has signed in (runbook).
    pgPolicy('operator_rename', {
      for: 'update',
      to: operator,
      using: sql`id = ${currentTenantId}`,
      withCheck: sql`id = ${currentTenantId}`,
    }),
  ],
).enableRLS();

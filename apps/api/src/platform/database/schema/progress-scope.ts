import { sql } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';

/** The WSH policy of the progress tables: the row's tenant and project are the transaction's. */
/** Tenant and project of the transaction, both. */
export const inScope = (table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}) => sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

/** Owner of the functions of the installation commands. */
export const provisioningDefiner = pgRole('pm_provisioning_definer').existing();

export const projectScopePolicy = (table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}) =>
  pgPolicy('tenant_project_scope', {
    as: 'permissive',
    for: 'all',
    to: ['pm_app'],
    using: inScope(table),
    withCheck: inScope(table),
  });

export const PPM_FULL = 1_000_000;
export const BP_FULL = 10_000;

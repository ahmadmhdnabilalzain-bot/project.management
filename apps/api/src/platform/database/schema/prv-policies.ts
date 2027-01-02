/** The two policies of a table that only the owning organisation reads and writes (class PRV). */
import { sql } from 'drizzle-orm';
import { type AnyPgColumn, type PgPolicy, pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';

const pmApp = pgRole('pm_app').existing();

type Owned = Record<'tenantId' | 'projectId' | 'ownerOrgId', AnyPgColumn>;

export function prvOwnerPolicies(table: Owned): PgPolicy[] {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const owner = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
  return [
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: pmApp,
      using: scope,
      withCheck: scope,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: pmApp,
      using: owner,
      withCheck: owner,
    }),
  ];
}

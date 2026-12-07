import { sql } from 'drizzle-orm';

/**
 * The tenant bound to the current transaction by `withTenant`.
 *
 * `NULLIF(..., '')` matters: once a pooled connection has run
 * `set_config('app.tenant_id', ..., true)`, Postgres reports the setting as the
 * empty string (not NULL) after the transaction ends, and `''::uuid` would
 * raise instead of matching nothing. With NULLIF a connection without tenant
 * context compares against NULL and sees zero rows.
 */
export const currentTenantId = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;

/**
 * The project bound to the current transaction by `withTenant({ projectId })` (ADR-0005
 * Amendment 2, section 1). Same `NULLIF` form as the tenant: a transaction without a
 * project compares against NULL and sees no project-scoped rows.
 */
export const currentProjectId = sql`nullif(current_setting('app.project_id', true), '')::uuid`;

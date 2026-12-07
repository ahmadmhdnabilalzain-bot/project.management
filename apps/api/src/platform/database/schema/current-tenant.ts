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

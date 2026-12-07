import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from '../database/schema/current-tenant.js';
import { tenants } from '../database/schema/tenants.js';
import { users } from '../database/schema/users.js';

/**
 * Database guard on the stored jsonb. The application limit is 64 KiB of JSON
 * text (`IdempotencyOptions.maxBodyBytes`); jsonb can be larger than its text, so the
 * guard is twice that and only catches a writer that skipped the service.
 */
export const MAX_STORED_BODY_BYTES = 131_072;

/**
 * The platform idempotency store (docs/api/conventions.md section 4, leader
 * ruling R6): one table for every module, class TEN, scoped to the tenant and
 * the tenant's own `users` row (never the global identity id), so one person in
 * two tenants, or two people, may use the same key text without colliding.
 *
 * A row is written in the same transaction as the business change and commits
 * with it, so a committed row always carries its response: a deferred
 * constraint trigger (see migration) refuses to commit a row without one.
 * Only 2xx responses are stored; any failure rolls the row back with the work.
 */
export const idempotencyKey = pgTable(
  'idempotency_key',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').notNull(),
    key: text('key').notNull(),
    /** Lowercase hex SHA-256 of method, route template, path parameters and canonical body. */
    requestFingerprint: text('request_fingerprint').notNull(),
    /** Null only inside the claiming transaction, before the response is recorded. */
    responseStatus: smallint('response_status'),
    /** Allow-listed headers only: Location, ETag, Content-Type. */
    responseHeaders: jsonb('response_headers').$type<Record<string, string>>(),
    /** Null for a response without a body (204). */
    responseBody: jsonb('response_body').$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ name: 'idempotency_key_pk', columns: [table.tenantId, table.userId, table.key] }),
    foreignKey({
      name: 'idempotency_key_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('idempotency_key_key_format', sql`${table.key} ~ '^[A-Za-z0-9._~-]{8,64}$'`),
    check(
      'idempotency_key_fingerprint_format',
      sql`${table.requestFingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'idempotency_key_status_2xx',
      sql`${table.responseStatus} is null or ${table.responseStatus} between 200 and 299`,
    ),
    check(
      'idempotency_key_response_complete',
      sql`(${table.responseStatus} is null) = (${table.responseHeaders} is null)`,
    ),
    check(
      'idempotency_key_body_size',
      sql`${table.responseBody} is null or pg_column_size(${table.responseBody}) <= ${sql.raw(String(MAX_STORED_BODY_BYTES))}`,
    ),
    check('idempotency_key_expiry_after_creation', sql`${table.expiresAt} > ${table.createdAt}`),
    index('idempotency_key_expires_at_idx').on(table.tenantId, table.expiresAt),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

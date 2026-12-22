import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** PostgreSQL `bytea`, read and written as a Node `Buffer`. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

/**
 * Wrapped data-encryption keys of the browser-session module (ADR-0011 D2): one
 * row per `kid`. A row is a DEK wrapped by the session key provider's own
 * key-encryption key, so it is useless without that provider. It holds no
 * tenant data (a session belongs to an identity and spans tenants), so the table
 * has no `tenant_id` and no row-level security; the RLS fitness test lists it with
 * that reason.
 *
 * The partial unique index allows exactly one active row, so two replicas that
 * start together create one first key without any session-level lock
 * (transaction poolers do not support them).
 */
export const sessionKey = pgTable(
  'session_key',
  {
    kid: uuid('kid').primaryKey().defaultRandom(),
    wrappedDek: bytea('wrapped_dek').notNull(),
    provider: text('provider').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('session_key_one_active')
      .on(sql`(true)`)
      .where(sql`${table.retiredAt} is null`),
    check('session_key_provider_not_blank', sql`length(btrim(${table.provider})) > 0`),
    check('session_key_wrapped_not_empty', sql`length(${table.wrappedDek}) > 0`),
  ],
);

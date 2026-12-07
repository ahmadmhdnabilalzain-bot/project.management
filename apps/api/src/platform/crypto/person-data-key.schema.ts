import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from '../database/schema/current-tenant.js';
import { tenants } from '../database/schema/tenants.js';

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

/** A wrapped 32-byte key is 60 bytes under the development adapter; a KMS blob is larger. Both fit. */
export const WRAPPED_KEY_MIN_BYTES = 16;
export const WRAPPED_KEY_MAX_BYTES = 512;

/**
 * One data key per person record, stored wrapped by the key port (D-07 envelope encryption).
 * `subject_id` is the opaque id of the person record (`person_record.id` once M11 lands, a signer
 * for the signatures module). There is deliberately no foreign key to it: this table belongs to
 * the platform and must not depend on a module's table.
 *
 * Class TEN (ADR-0005 Amendment 2, RULINGS §2): tenant-wide, one `tenant_isolation` policy.
 * It is not PRV because the key table is only ever read by `PersonDataKeys` on the server, never
 * returned to a caller, and its consumers sit in different classes (a PRV staff document and a
 * WSH signature snapshot both seal under the same person's key). Who may decrypt is decided by
 * the policy check on the record that holds the ciphertext, which runs before the service is called.
 * Wrapped material is useless without the key port, and a database reader without the root key
 * gets nothing.
 *
 * **Crypto-shredding** (PDPL erasure): `PersonDataKeys.destroy` sets `wrapped_key` and
 * `wrapping_key_id` to NULL and stamps `destroyed_at`. The row stays as a tombstone, so an
 * erased person can never be handed a fresh key by accident, and the ciphertexts that named
 * `key_id` become unreadable for good. No row is ever deleted and no other column ever changes.
 */
export const personDataKey = pgTable(
  'person_data_key',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    subjectId: uuid('subject_id').notNull(),
    /** The id written into every envelope sealed under this key. Not secret. */
    keyId: uuid('key_id').notNull().defaultRandom(),
    /** Which wrapping key (a fingerprint or a KMS key id) wrapped this data key. NULL once destroyed. */
    wrappingKeyId: text('wrapping_key_id'),
    /** The wrapped data key. NULL once destroyed. */
    wrappedKey: bytea('wrapped_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    destroyedAt: timestamp('destroyed_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: 'person_data_key_pk', columns: [table.tenantId, table.subjectId] }),
    unique('person_data_key_key_id_uq').on(table.tenantId, table.keyId),
    check(
      'person_data_key_state',
      sql`(${table.destroyedAt} is null and ${table.wrappedKey} is not null and ${table.wrappingKeyId} is not null)
        or (${table.destroyedAt} is not null and ${table.wrappedKey} is null and ${table.wrappingKeyId} is null)`,
    ),
    check(
      'person_data_key_wrapped_size',
      sql`${table.wrappedKey} is null or octet_length(${table.wrappedKey}) between ${sql.raw(String(WRAPPED_KEY_MIN_BYTES))} and ${sql.raw(String(WRAPPED_KEY_MAX_BYTES))}`,
    ),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

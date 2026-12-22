import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  uniqueIndex,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../database/schema/current-scope.js';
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
export const LOST_REASON_MAX = 500;

/**
 * Data keys per person record, stored wrapped by the key port (D-07 envelope encryption). A person
 * has one **current** key and any number of earlier **versions** (`rotate`): new writes seal under
 * the current key, and a read finds its key by the key id inside the envelope, so old values stay
 * readable until they are re-sealed. There is no tenant-level key: each person's keys are wrapped
 * by the deployment's master key, with tenant, person and key id bound in the wrap context.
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
 * `wrapping_key_id` to NULL and stamps `destroyed_at` on **every version** of the person. The rows
 * stay as tombstones, so an erased person can never be handed a fresh key by accident, and the
 * ciphertexts that named any `key_id` become unreadable for good. No row is ever deleted. A
 * trigger (migration) makes the tombstone one-way: once `destroyed_at` is set, no column changes.
 *
 * **Holder** (L61-PEOPLE, `docs/design/named-people-privacy.md`): every key row belongs to the
 * organisation that holds the person's records, and only that organisation's scope sees it, so
 * that no other party can count an installation's people from their key ids. For a record-only
 * employer the holder is the main contractor (RULINGS §14). One person may hold a key at two
 * organisations; an erasure runs once for each holder. A record another party may read must not
 * rely on that party opening this key.
 */
export const personDataKey = pgTable(
  'person_data_key',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** The organisation that holds the person's records; the reserved id for the canary. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    /** The id written into every envelope sealed under this key. Not secret. */
    keyId: uuid('key_id').notNull().defaultRandom(),
    /** Which wrapping key (a fingerprint or a KMS key id) wrapped this data key. NULL once destroyed. */
    wrappingKeyId: text('wrapping_key_id'),
    /** The wrapped data key. NULL once destroyed. */
    wrappedKey: bytea('wrapped_key'),
    /** The key new values are sealed under. Exactly one row per person is current. */
    isCurrent: boolean('is_current').notNull().default(true),
    /**
     * The same data key wrapped to the offline escrow key (ADR-0019 D5.2). It lives on the key's
     * own row so that it is written, backed up and destroyed with the key. NULL when the
     * installation has no escrow key, or once destroyed.
     */
    escrowKeyId: text('escrow_key_id'),
    escrowWrappedKey: bytea('escrow_wrapped_key'),
    /**
     * Set by an operator for a key nothing can open (a damaged row, a missing escrow copy). The
     * wrapped bytes stay, so that a copy found later still recovers it. Not an erasure: reads
     * answer `DATA_KEY_LOST`, never `DATA_KEY_DESTROYED`.
     */
    lostAt: timestamp('lost_at', { withTimezone: true }),
    lostReason: text('lost_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    destroyedAt: timestamp('destroyed_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({
      name: 'person_data_key_pk',
      columns: [table.tenantId, table.subjectId, table.keyId],
    }),
    unique('person_data_key_key_id_uq').on(table.tenantId, table.keyId),
    // At most one current key per person and holder. A tombstoned person keeps its current row, which is
    // what stops a new key from being created for them.
    uniqueIndex('person_data_key_current_uq')
      .on(table.tenantId, table.ownerOrgId, table.subjectId)
      .where(sql`${table.isCurrent}`),
    check(
      'person_data_key_state',
      sql`(${table.destroyedAt} is null and ${table.wrappedKey} is not null and ${table.wrappingKeyId} is not null)
        or (${table.destroyedAt} is not null and ${table.wrappedKey} is null and ${table.wrappingKeyId} is null)`,
    ),
    check(
      'person_data_key_wrapped_size',
      sql`${table.wrappedKey} is null or octet_length(${table.wrappedKey}) between ${sql.raw(String(WRAPPED_KEY_MIN_BYTES))} and ${sql.raw(String(WRAPPED_KEY_MAX_BYTES))}`,
    ),
    check(
      'person_data_key_escrow',
      sql`(${table.escrowWrappedKey} is null) = (${table.escrowKeyId} is null)
        and (${table.destroyedAt} is null or ${table.escrowWrappedKey} is null)`,
    ),
    check(
      'person_data_key_lost',
      sql`(${table.lostAt} is null) = (${table.lostReason} is null)
        and (${table.destroyedAt} is null or ${table.lostAt} is null)
        and char_length(${table.lostReason}) between 1 and ${sql.raw(String(LOST_REASON_MAX))}`,
    ),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();

/**
 * One known value per tenant, sealed like any personal field (ADR-0019 D5.2). Opening it proves
 * that the keys in front of the database are the right ones, without reading anybody's data.
 * Class TEN. Written once, never changed.
 */
export const keyCanary = pgTable(
  'key_canary',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    envelope: bytea('envelope').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

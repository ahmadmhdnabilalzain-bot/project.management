import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { tenants } from '../../platform/database/schema/tenants.js';

export const SIGNATURE_KEY_STATUSES = ['active', 'retired', 'compromised'] as const;

/**
 * The seal keys of each tenant (signatures design 5.2 and 5.3). Only the public half is stored: it
 * verifies every seal it made, for good, whatever happens to the private key at the provider.
 * Rows are never deleted, and a trigger lets a status move forward only. Class TEN.
 */
export const signatureKey = pgTable(
  'signature_key',
  {
    id: uuid('id').notNull().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    purpose: text('purpose').notNull(),
    /** 1 for the first key of a purpose, then one more at each replacement. */
    epoch: integer('epoch').notNull(),
    /** The key reference at the key port, and the `kid` in a sealed envelope. */
    kid: text('kid').notNull(),
    alg: text('alg').notNull(),
    /** The raw 32-byte public key, base64url: the `x` of its JWK. */
    publicKey: text('public_key').notNull(),
    /** Which key provider holds the private half. */
    providerRef: text('provider_ref').notNull(),
    status: text('status', { enum: SIGNATURE_KEY_STATUSES }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    compromisedAt: timestamp('compromised_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: 'signature_key_pk', columns: [table.tenantId, table.id] }),
    unique('signature_key_kid_uq').on(table.tenantId, table.kid),
    unique('signature_key_epoch_uq').on(table.tenantId, table.purpose, table.epoch),
    uniqueIndex('signature_key_active_uq')
      .on(table.tenantId, table.purpose)
      .where(sql`${table.status} = 'active'`),
    check('signature_key_purpose', sql`${table.purpose} = 'signature.seal'`),
    check('signature_key_alg', sql`${table.alg} = 'EdDSA'`),
    check('signature_key_public_key', sql`${table.publicKey} ~ '^[A-Za-z0-9_-]{43}$'`),
    check(
      'signature_key_state',
      sql`(${table.status} = 'active' and ${table.retiredAt} is null and ${table.compromisedAt} is null)
        or (${table.status} = 'retired' and ${table.retiredAt} is not null and ${table.compromisedAt} is null)
        or (${table.status} = 'compromised' and ${table.compromisedAt} is not null)`,
    ),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn, tenantPolicy } from './common.js';
import { users } from './users.js';

/**
 * A single-use invitation to link a login identity to one tenant user. Only the
 * holder of the identity can redeem it, by presenting a verified token subject
 * (ADR-0011); a tenant admin can issue an invitation but never chooses which
 * identity ends up on the user. The raw token is shown once at issue time and
 * never stored: only its SHA-256 hash is, as 64 lower-case hex characters.
 */
export const userInvitations = pgTable(
  'user_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Set when the invitation is redeemed; a row with this set can never be redeemed again. */
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('user_invitations_token_hash_unique').on(table.tokenHash),
    index('user_invitations_tenant_id_idx').on(table.tenantId),
    index('user_invitations_user_idx').on(table.tenantId, table.userId),
    foreignKey({
      name: 'user_invitations_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'user_invitations_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('user_invitations_token_hash_valid', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('user_invitations_expiry_after_creation', sql`${table.expiresAt} > ${table.createdAt}`),
    tenantPolicy(table),
  ],
).enableRLS();

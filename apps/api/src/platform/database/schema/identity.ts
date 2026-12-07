import { sql } from 'drizzle-orm';
import {
  check,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * The NOLOGIN role that owns `identity_for_subject` and `ensure_identity`
 * (ADR-0005 Amendment 1). It owns no table: it holds the two grants and the two
 * policies below, so row-level security applies to it like any other role. Created
 * by infrastructure (infra/docker/postgres/init/01-roles.sql).
 */
export const identityRole = pgRole('pm_identity').existing();

/**
 * The global identity table (ADR-0005 Amendment 1): one row per verified
 * (issuer, subject) pair, mapped to a stable `identity_id`. It holds no
 * personal data and no tenant data. `pm_app` has no grant on it and reaches it
 * only through the two `SECURITY DEFINER` functions.
 */
export const identity = pgTable(
  'identity',
  {
    identityId: uuid('identity_id').primaryKey().defaultRandom(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('identity_issuer_subject_uq').on(table.issuer, table.subject),
    check('identity_issuer_length', sql`char_length(${table.issuer}) between 1 and 512`),
    check('identity_subject_length', sql`char_length(${table.subject}) between 1 and 512`),
    // Global table, so no tenant predicate exists; the role is the whole check (allow-listed in the RLS fitness test).
    pgPolicy('identity_lookup', { for: 'select', to: identityRole, using: sql`true` }),
    pgPolicy('identity_register', { for: 'insert', to: identityRole, withCheck: sql`true` }),
  ],
).enableRLS();

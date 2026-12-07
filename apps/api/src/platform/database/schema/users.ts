import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { envelopeColumns, inList, tenantIdColumn, tenantPolicy } from './common.js';
import { LOCALES, MFA_STATUSES } from './tenancy-enums.js';

/**
 * A person who logs in (spec 01 §3.1, §4.2). Labourers are NOT users (R-20).
 *
 * `identity_id` is the subject of the global login (Keycloak, ADR-0004), null
 * until the person first signs in. There is deliberately no email column: the
 * identity provider owns credentials and contact details.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    identityId: text('identity_id'),
    displayName: text('display_name').notNull(),
    locale: text('locale').notNull().default('en'),
    mobile: text('mobile'),
    mfaStatus: text('mfa_status').notNull().default('not_enrolled'),
    ...envelopeColumns(),
  },
  (table) => [
    unique('users_tenant_id_id_unique').on(table.tenantId, table.id),
    // Partial: a soft-deleted user must not block the same login identity from being used again.
    uniqueIndex('users_tenant_id_identity_id_unique')
      .on(table.tenantId, table.identityId)
      .where(sql`${table.deletedAt} is null`),
    index('users_tenant_id_idx').on(table.tenantId),
    check('users_display_name_not_blank', sql`length(btrim(${table.displayName})) > 0`),
    check(
      'users_identity_id_not_blank',
      sql`${table.identityId} is null or length(btrim(${table.identityId})) > 0`,
    ),
    check('users_locale_valid', inList(table.locale, LOCALES)),
    check('users_mfa_status_valid', inList(table.mfaStatus, MFA_STATUSES)),
    check('users_version_positive', sql`${table.version} >= 1`),
    tenantPolicy(table),
  ],
).enableRLS();

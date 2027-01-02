import {
  STAMP_PURPOSES,
  STAMP_REVOKE_REASONS,
  STAMP_STATUSES,
  STAMP_VERSION_STATUSES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { users } from '../../../platform/database/schema/users.js';
import { bytea } from '../signature-evidence.schema.js';

/**
 * The register of company stamps (design `digital-signatures-basic.md` section 9). Class PRV with
 * no project line: only the owning organisation reads a row. Nothing is deleted; the application
 * may change only the columns of a state (grants in the migration).
 */

const pmApp = pgRole('pm_app').existing();

const ownerOnly = (table: { readonly tenantId: AnyPgColumn; readonly ownerOrgId: AnyPgColumn }) => [
  pgPolicy('tenant_isolation', {
    for: 'all',
    to: pmApp,
    using: sql`${table.tenantId} = ${currentTenantId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId}`,
  }),
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
  }),
];

const owned = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const orgStamps = pgTable(
  'org_stamp',
  {
    ...owned(),
    purpose: text('purpose').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('draft'),
    /** One administrator's request to revoke the whole stamp; another one completes it. */
    revokeRequestedBy: uuid('revoke_requested_by'),
    revokeReason: text('revoke_reason'),
    revokeEffectiveFrom: instant('revoke_effective_from'),
    revokedBy: uuid('revoked_by'),
    createdBy: uuid('created_by').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('org_stamp_owner_key').on(table.tenantId, table.ownerOrgId, table.id),
    uniqueIndex('org_stamp_one_per_purpose')
      .on(table.tenantId, table.ownerOrgId, table.purpose)
      .where(sql`${table.status} <> 'revoked'`),
    foreignKey({
      name: 'org_stamp_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check('org_stamp_purpose_valid', inList(table.purpose, STAMP_PURPOSES)),
    check('org_stamp_status_valid', inList(table.status, STAMP_STATUSES)),
    check('org_stamp_reason_valid', inList(table.revokeReason, STAMP_REVOKE_REASONS)),
    check(
      'org_stamp_revoked_by_two',
      sql`${table.status} <> 'revoked' or (${table.revokedBy} is not null and ${table.revokeRequestedBy} is not null and ${table.revokedBy} <> ${table.revokeRequestedBy} and ${table.revokeReason} is not null and ${table.revokeEffectiveFrom} is not null)`,
    ),
    check('org_stamp_name_length', sql`char_length(${table.name}) between 1 and 120`),
    ...ownerOnly(table),
  ],
).enableRLS();

export const orgStampVersions = pgTable(
  'org_stamp_version',
  {
    ...owned(),
    stampId: uuid('stamp_id').notNull(),
    versionNo: integer('version_no').notNull(),
    image: bytea('image').notNull(),
    imageSha256: text('image_sha256').notNull(),
    textEn: text('text_en').notNull(),
    textAr: text('text_ar').notNull(),
    status: text('status').notNull().default('current'),
    revokeReason: text('revoke_reason'),
    revokeEffectiveFrom: instant('revoke_effective_from'),
    createdBy: uuid('created_by').notNull(),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('org_stamp_version_no').on(
      table.tenantId,
      table.ownerOrgId,
      table.stampId,
      table.versionNo,
    ),
    uniqueIndex('org_stamp_version_one_current')
      .on(table.tenantId, table.ownerOrgId, table.stampId)
      .where(sql`${table.status} = 'current'`),
    foreignKey({
      name: 'org_stamp_version_stamp_fk',
      columns: [table.tenantId, table.ownerOrgId, table.stampId],
      foreignColumns: [orgStamps.tenantId, orgStamps.ownerOrgId, orgStamps.id],
    }),
    check('org_stamp_version_status_valid', inList(table.status, STAMP_VERSION_STATUSES)),
    check('org_stamp_version_reason_valid', inList(table.revokeReason, STAMP_REVOKE_REASONS)),
    check(
      'org_stamp_version_revoked_says_why',
      sql`(${table.status} = 'revoked') = (${table.revokeReason} is not null and ${table.revokeEffectiveFrom} is not null)`,
    ),
    check('org_stamp_version_digest', sql`${table.imageSha256} ~ '^[0-9a-f]{64}$'`),
    check('org_stamp_version_image_size', sql`octet_length(${table.image}) between 1 and 512000`),
    ...ownerOnly(table),
  ],
).enableRLS();

export const orgStampSignatories = pgTable(
  'org_stamp_signatory',
  {
    ...owned(),
    stampId: uuid('stamp_id').notNull(),
    userId: uuid('user_id').notNull(),
    roleLabel: text('role_label').notNull(),
    authorisedBy: uuid('authorised_by').notNull(),
    validFrom: instant('valid_from').notNull().defaultNow(),
    /** Set once, when the authority ends. A new authority is a new row. */
    validTo: instant('valid_to'),
    removedBy: uuid('removed_by'),
  },
  (table) => [
    uniqueIndex('org_stamp_signatory_one_live')
      .on(table.tenantId, table.ownerOrgId, table.stampId, table.userId)
      .where(sql`${table.validTo} is null`),
    foreignKey({
      name: 'org_stamp_signatory_stamp_fk',
      columns: [table.tenantId, table.ownerOrgId, table.stampId],
      foreignColumns: [orgStamps.tenantId, orgStamps.ownerOrgId, orgStamps.id],
    }),
    foreignKey({
      name: 'org_stamp_signatory_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('org_stamp_signatory_not_self', sql`${table.authorisedBy} <> ${table.userId}`),
    check('org_stamp_signatory_role_length', sql`char_length(${table.roleLabel}) between 1 and 80`),
    ...ownerOnly(table),
  ],
).enableRLS();

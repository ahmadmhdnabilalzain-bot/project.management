import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { tenants } from '../../platform/database/schema/tenants.js';
import {
  ALERT_AUDIENCES,
  DOCUMENT_DOMAINS,
  EMIRATE_PROFILES,
  EXPIRY_SOURCES,
  LEGAL_BASES,
  REGIMES,
  ROW_ORIGINS,
  SENSITIVITIES,
  SEVERITIES,
  STAFF_TIERS,
  STATUS_CATEGORIES,
  SUBJECT_KINDS,
} from './vocabulary.js';

/**
 * Reference data of staff and company documents (design
 * `docs/design/staff-and-company-documents.md` section 2.3). Class TEN: one equality policy on
 * `tenant_id`. No person and no document lives here. Nothing is deleted: a type or a requirement
 * is deactivated, and the runtime role has no DELETE grant. The runtime role also cannot write a
 * `system` row (trigger in the migration): the catalogue is seeded by provisioning.
 *
 * A severity of `blocking` is about eligibility for work only. A missing document never blocks an
 * upload; it gives a note.
 */

/** SQL `'a', 'b'` for a constant list from code, never user input. */
const quoted = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));
const oneOf = (column: unknown, values: readonly string[]) => sql`${column} in (${quoted(values)})`;

const envelope = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  origin: text('origin').notNull(),
  catalogueVersion: integer('catalogue_version').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Null for a seeded row. */
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  /** Optimistic-concurrency counter, incremented by every update. */
  rowVersion: integer('row_version').notNull().default(1),
});

export const documentTypes = pgTable(
  'document_type',
  {
    ...envelope(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    /** Draft Arabic until a native reader has reviewed it. */
    nameAr: text('name_ar').notNull(),
    subjectKind: text('subject_kind').notNull(),
    domain: text('domain').notNull(),
    statusCategory: text('status_category').notNull(),
    sensitivity: text('sensitivity').notNull(),
    health: boolean('health').notNull(),
    hasNumber: boolean('has_number').notNull(),
    numberRequired: boolean('number_required').notNull(),
    hasExpiry: boolean('has_expiry').notNull(),
    expirySource: text('expiry_source').notNull(),
    externalOwner: text('external_owner'),
    /** Empty means: use the tenant default (no alert at all when the type has no expiry). */
    defaultAlertOffsetsDays: integer('default_alert_offsets_days').array().notNull(),
    alertAudience: text('alert_audience').array().notNull(),
    emirateProfile: text('emirate_profile').notNull(),
    legalBasis: text('legal_basis').notNull(),
    /** Set only where the research read an official page. */
    sourceRef: text('source_ref'),
    active: boolean('active').notNull().default(true),
  },
  (table) => [
    unique('document_type_tenant_code_unique').on(table.tenantId, table.code),
    unique('document_type_tenant_id_unique').on(table.tenantId, table.id),
    check('document_type_origin_valid', oneOf(table.origin, ROW_ORIGINS)),
    check('document_type_code_length', sql`char_length(${table.code}) between 1 and 64`),
    check(
      'document_type_names_length',
      sql`char_length(${table.nameEn}) between 1 and 200 and char_length(${table.nameAr}) between 1 and 200`,
    ),
    check('document_type_subject_kind_valid', oneOf(table.subjectKind, SUBJECT_KINDS)),
    check('document_type_domain_valid', oneOf(table.domain, DOCUMENT_DOMAINS)),
    check(
      'document_type_company_domain',
      sql`(${table.subjectKind} = 'company') = (${table.domain} = 'company')`,
    ),
    check('document_type_status_category_valid', oneOf(table.statusCategory, STATUS_CATEGORIES)),
    check('document_type_sensitivity_valid', oneOf(table.sensitivity, SENSITIVITIES)),
    check(
      'document_type_health_person',
      sql`not ${table.health} or ${table.subjectKind} = 'person'`,
    ),
    check('document_type_number_required', sql`not ${table.numberRequired} or ${table.hasNumber}`),
    check('document_type_expiry_source_valid', oneOf(table.expirySource, EXPIRY_SOURCES)),
    check(
      'document_type_external_owner',
      sql`(${table.expirySource} = 'external') = (${table.externalOwner} is not null)`,
    ),
    check(
      'document_type_alert_offsets_valid',
      sql`cardinality(${table.defaultAlertOffsetsDays}) <= 8 and array_position(${table.defaultAlertOffsetsDays}, null) is null and 1 <= all(${table.defaultAlertOffsetsDays}) and 365 >= all(${table.defaultAlertOffsetsDays})`,
    ),
    check(
      'document_type_alert_audience_valid',
      sql`cardinality(${table.alertAudience}) >= 1 and array_position(${table.alertAudience}, null) is null and ${table.alertAudience} <@ ARRAY[${quoted(ALERT_AUDIENCES)}]::text[]`,
    ),
    check('document_type_emirate_valid', oneOf(table.emirateProfile, EMIRATE_PROFILES)),
    check('document_type_legal_basis_valid', oneOf(table.legalBasis, LEGAL_BASES)),
    check(
      'document_type_law_is_system',
      sql`${table.legalBasis} <> 'law' or ${table.origin} = 'system'`,
    ),
    check(
      'document_type_law_is_sourced',
      sql`${table.legalBasis} <> 'law' or ${table.sourceRef} is not null`,
    ),
    check('document_type_row_version_positive', sql`${table.rowVersion} >= 1`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const staffRoles = pgTable(
  'staff_role',
  {
    ...envelope(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar').notNull(),
    departmentCode: text('department_code').notNull(),
    tier: text('tier').notNull(),
    /** Party types that normally have the role. Information only, never an access rule. */
    partyTypes: text('party_types').array().notNull(),
    sortOrder: integer('sort_order').notNull(),
    /** Version of this role's requirement rows (design section 4.6). Server-written only. */
    requirementsChangedAt: timestamp('requirements_changed_at', { withTimezone: true }),
  },
  (table) => [
    unique('staff_role_tenant_code_unique').on(table.tenantId, table.code),
    unique('staff_role_tenant_id_unique').on(table.tenantId, table.id),
    check('staff_role_origin_valid', oneOf(table.origin, ROW_ORIGINS)),
    check('staff_role_code_length', sql`char_length(${table.code}) between 1 and 64`),
    check(
      'staff_role_names_length',
      sql`char_length(${table.nameEn}) between 1 and 200 and char_length(${table.nameAr}) between 1 and 200`,
    ),
    check('staff_role_tier_valid', oneOf(table.tier, STAFF_TIERS)),
    check('staff_role_party_types_no_null', sql`array_position(${table.partyTypes}, null) is null`),
    check('staff_role_row_version_positive', sql`${table.rowVersion} >= 1`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const DEFAULT_ALERT_OFFSETS_DAYS: readonly number[] = [90, 60, 30, 7];
export const DEFAULT_EXPIRED_REPEAT_DAYS = 7;
export const DEFAULT_STATUS_STALE_AFTER_HOURS = 36;

/**
 * One row per tenant: the alert defaults and the two versions of the matrix that are not per role
 * (design sections 2.3 and 4.6). `row_version` moves only when a client-writable field changes
 * (trigger in the migration), so a matrix write never makes an administrator's `If-Match` stale.
 */
export const complianceSettings = pgTable(
  'compliance_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    defaultAlertOffsetsDays: integer('default_alert_offsets_days')
      .array()
      .notNull()
      .default(sql.raw(`'{${DEFAULT_ALERT_OFFSETS_DAYS.join(',')}}'`)),
    expiredRepeatDays: integer('expired_repeat_days')
      .notNull()
      .default(DEFAULT_EXPIRED_REPEAT_DAYS),
    statusStaleAfterHours: integer('status_stale_after_hours')
      .notNull()
      .default(DEFAULT_STATUS_STALE_AFTER_HOURS),
    /** Version of the baseline requirement rows. Server-written only. */
    requirementsChangedAt: timestamp('requirements_changed_at', { withTimezone: true }),
    /** Version of the company-document requirement rows. Server-written only. */
    companyRequirementsChangedAt: timestamp('company_requirements_changed_at', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('compliance_settings_tenant_unique').on(table.tenantId),
    check(
      'compliance_settings_alert_offsets_valid',
      sql`cardinality(${table.defaultAlertOffsetsDays}) between 1 and 8 and array_position(${table.defaultAlertOffsetsDays}, null) is null and 1 <= all(${table.defaultAlertOffsetsDays}) and 365 >= all(${table.defaultAlertOffsetsDays})`,
    ),
    check(
      'compliance_settings_expired_repeat_valid',
      sql`${table.expiredRepeatDays} between 1 and 90`,
    ),
    check(
      'compliance_settings_stale_after_valid',
      sql`${table.statusStaleAfterHours} between 1 and 168`,
    ),
    check('compliance_settings_row_version_positive', sql`${table.rowVersion} >= 1`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

export const documentRequirements = pgTable(
  'document_requirement',
  {
    ...envelope(),
    /** Null: the baseline that applies to every person. */
    staffRoleId: uuid('staff_role_id'),
    documentTypeId: uuid('document_type_id').notNull(),
    severity: text('severity').notNull(),
    basis: text('basis').notNull(),
    emirateProfile: text('emirate_profile').notNull(),
    appliesToRegime: text('applies_to_regime').notNull(),
    active: boolean('active').notNull().default(true),
    sourceRef: text('source_ref'),
    note: text('note'),
    /** Identity of a seeded row, so seeding again never brings back what a tenant changed. */
    seedKey: text('seed_key'),
  },
  (table) => [
    foreignKey({
      name: 'document_requirement_role_fk',
      columns: [table.tenantId, table.staffRoleId],
      foreignColumns: [staffRoles.tenantId, staffRoles.id],
    }),
    foreignKey({
      name: 'document_requirement_type_fk',
      columns: [table.tenantId, table.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    unique('document_requirement_seed_key_unique').on(table.tenantId, table.seedKey),
    index('document_requirement_role_idx').on(table.tenantId, table.staffRoleId),
    index('document_requirement_type_idx').on(table.tenantId, table.documentTypeId),
    uniqueIndex('document_requirement_active_role_unique')
      .on(
        table.tenantId,
        table.staffRoleId,
        table.documentTypeId,
        table.emirateProfile,
        table.appliesToRegime,
      )
      .where(sql`${table.active} and ${table.staffRoleId} is not null`),
    uniqueIndex('document_requirement_active_baseline_unique')
      .on(table.tenantId, table.documentTypeId, table.emirateProfile, table.appliesToRegime)
      .where(sql`${table.active} and ${table.staffRoleId} is null`),
    check('document_requirement_origin_valid', oneOf(table.origin, ROW_ORIGINS)),
    check(
      'document_requirement_seed_key_system',
      sql`(${table.origin} = 'system') = (${table.seedKey} is not null)`,
    ),
    // Only the catalogue may state that something is law: a law row can never be relaxed.
    check(
      'document_requirement_law_is_system',
      sql`${table.basis} <> 'law' or ${table.origin} = 'system'`,
    ),
    check(
      'document_requirement_law_is_sourced',
      sql`${table.basis} <> 'law' or ${table.sourceRef} is not null`,
    ),
    check('document_requirement_severity_valid', oneOf(table.severity, SEVERITIES)),
    check('document_requirement_basis_valid', oneOf(table.basis, LEGAL_BASES)),
    check('document_requirement_emirate_valid', oneOf(table.emirateProfile, EMIRATE_PROFILES)),
    check('document_requirement_regime_valid', oneOf(table.appliesToRegime, REGIMES)),
    check(
      'document_requirement_note_length',
      sql`${table.note} is null or char_length(${table.note}) between 1 and 500`,
    ),
    check('document_requirement_row_version_positive', sql`${table.rowVersion} >= 1`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

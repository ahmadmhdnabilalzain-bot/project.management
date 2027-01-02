/**
 * The plant register (`docs/design/06-plant-and-equipment-hire.md` 2.4, 2.5). Every table is WSH:
 * what stands on a site and whether it is certified is read by the companies on the project. No
 * table has a money column or a contract id; the price of a hire is CON and comes later (P-8).
 *
 * A machine's status and its certification are read from these rows and the day, never stored, so
 * neither can fall behind its facts.
 */
import {
  PLANT_CAPACITY_UNITS,
  PLANT_CATEGORIES,
  PLANT_CERTIFICATE_STORED_STATUSES,
  PLANT_CERTIFICATE_TYPES,
  PLANT_OWNERSHIP,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { locationNodes } from '../../../platform/database/schema/project-structure.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';

export const PLANT_ASSET_RECORD_TYPE = 'plant_asset';
export const PLANT_CERTIFICATE_RECORD_TYPE = 'plant_certificate';

const wshPolicies = (table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return [
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    // Only an active party writes, as on every record a suspended company may still read.
    ...grtWritePolicies(),
  ];
};

const scopeColumns = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
});

const companyKey = (tenantId: AnyPgColumn, orgId: AnyPgColumn, name: string) =>
  foreignKey({
    name,
    columns: [tenantId, orgId],
    foreignColumns: [organisations.tenantId, organisations.id],
  }).onDelete('restrict');

export const plantAssets = pgTable(
  'plant_assets',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    ref: text('ref').notNull(),
    ownership: text('ownership', { enum: PLANT_OWNERSHIP }).notNull(),
    category: text('category', { enum: PLANT_CATEGORIES }).notNull(),
    makeModel: text('make_model').notNull(),
    serialNo: text('serial_no'),
    plateNo: text('plate_no'),
    yearOfManufacture: integer('year_of_manufacture'),
    capacityValue: numeric('capacity_value', { precision: 12, scale: 3, mode: 'number' }),
    capacityUnit: text('capacity_unit', { enum: PLANT_CAPACITY_UNITS }),
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** Set on hired plant; may be a company without a login (L-061). */
    supplierOrgId: uuid('supplier_org_id'),
    /** Whose work uses the machine. */
    userOrgId: uuid('user_org_id').notNull(),
    /** The company that registered the machine, and the only one that changes it. */
    recordedOrgId: uuid('recorded_org_id').notNull(),
    locationNodeId: uuid('location_node_id'),
    onSiteFrom: date('on_site_from'),
    expectedReleaseOn: date('expected_release_on'),
    /** Taken from the category when registered, so a later rule change unblocks nothing. */
    certRequired: boolean('cert_required').notNull(),
    demobilisedOn: date('demobilised_on'),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('plant_assets_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('plant_assets_ref_uq').on(table.tenantId, table.projectId, table.ref),
    uniqueIndex('plant_assets_serial_live_uq')
      .on(table.tenantId, table.projectId, table.ownerOrgId, table.serialNo)
      .where(sql`${table.serialNo} is not null and ${table.demobilisedOn} is null`),
    index('plant_assets_category_idx').on(table.tenantId, table.projectId, table.category),
    index('plant_assets_user_idx').on(table.tenantId, table.projectId, table.userOrgId),
    index('plant_assets_location_idx').on(table.tenantId, table.projectId, table.locationNodeId),
    foreignKey({
      name: 'plant_assets_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'plant_assets_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.ownerOrgId, 'plant_assets_owner_fk'),
    companyKey(table.tenantId, table.supplierOrgId, 'plant_assets_supplier_fk'),
    companyKey(table.tenantId, table.userOrgId, 'plant_assets_user_fk'),
    companyKey(table.tenantId, table.recordedOrgId, 'plant_assets_recorder_fk'),
    check('plant_assets_ownership_valid', inList(table.ownership, PLANT_OWNERSHIP)),
    check('plant_assets_category_valid', inList(table.category, PLANT_CATEGORIES)),
    check('plant_assets_make_model_present', sql`btrim(${table.makeModel}) <> ''`),
    check(
      'plant_assets_supplier_of_hired',
      sql`(${table.ownership} = 'hired') = (${table.supplierOrgId} is not null)`,
    ),
    check(
      'plant_assets_serial_of_certified',
      sql`not ${table.certRequired} or coalesce(btrim(${table.serialNo}), '') <> ''`,
    ),
    check(
      'plant_assets_capacity_paired',
      sql`(${table.capacityValue} is null) = (${table.capacityUnit} is null)`,
    ),
    check('plant_assets_capacity_positive', sql`${table.capacityValue} > 0`),
    check('plant_assets_capacity_unit_valid', inList(table.capacityUnit, PLANT_CAPACITY_UNITS)),
    ...wshPolicies(table),
  ],
).enableRLS();

/** Where a machine has stood. Insert-only: the application login cannot change or delete a row. */
export const plantAssetMoves = pgTable(
  'plant_asset_moves',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    assetId: uuid('asset_id').notNull(),
    fromNodeId: uuid('from_node_id'),
    toNodeId: uuid('to_node_id').notNull(),
    movedAt: timestamp('moved_at', { withTimezone: true }).notNull(),
    movedBy: uuid('moved_by').notNull(),
  },
  (table) => [
    index('plant_asset_moves_asset_idx').on(table.tenantId, table.projectId, table.assetId),
    index('plant_asset_moves_from_idx').on(table.tenantId, table.projectId, table.fromNodeId),
    index('plant_asset_moves_to_idx').on(table.tenantId, table.projectId, table.toNodeId),
    foreignKey({
      name: 'plant_asset_moves_asset_fk',
      columns: [table.tenantId, table.projectId, table.assetId],
      foreignColumns: [plantAssets.tenantId, plantAssets.projectId, plantAssets.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'plant_asset_moves_from_fk',
      columns: [table.tenantId, table.projectId, table.fromNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'plant_asset_moves_to_fk',
      columns: [table.tenantId, table.projectId, table.toNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    ...wshPolicies(table),
  ],
).enableRLS();

/** A certificate is never edited: it is decided once, and a newer one replaces it. */
export const plantCertificates = pgTable(
  'plant_certificates',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    ref: text('ref').notNull(),
    assetId: uuid('asset_id').notNull(),
    certificateType: text('certificate_type', { enum: PLANT_CERTIFICATE_TYPES }).notNull(),
    issuingBody: text('issuing_body').notNull(),
    accreditationRef: text('accreditation_ref'),
    certificateNo: text('certificate_no').notNull(),
    serialNoOnCertificate: text('serial_no_on_certificate').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to').notNull(),
    status: text('status', { enum: PLANT_CERTIFICATE_STORED_STATUSES })
      .notNull()
      .default('pending_verification'),
    recordedBy: uuid('recorded_by').notNull(),
    /** The company that recorded it: the one that may attach its file. */
    recordedOrgId: uuid('recorded_org_id').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    /** The files the confirmer looked at: what "verified" stands on. */
    verifiedFileIds: uuid('verified_file_ids').array(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('plant_certificates_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('plant_certificates_ref_uq').on(table.tenantId, table.projectId, table.ref),
    uniqueIndex('plant_certificates_number_live_uq')
      .on(
        table.tenantId,
        table.projectId,
        table.assetId,
        table.certificateType,
        table.certificateNo,
      )
      .where(sql`${table.status} <> 'rejected'`),
    index('plant_certificates_asset_idx').on(table.tenantId, table.projectId, table.assetId),
    foreignKey({
      name: 'plant_certificates_asset_fk',
      columns: [table.tenantId, table.projectId, table.assetId],
      foreignColumns: [plantAssets.tenantId, plantAssets.projectId, plantAssets.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.recordedOrgId, 'plant_certificates_company_fk'),
    check('plant_certificates_type_valid', inList(table.certificateType, PLANT_CERTIFICATE_TYPES)),
    check(
      'plant_certificates_status_valid',
      inList(table.status, PLANT_CERTIFICATE_STORED_STATUSES),
    ),
    check('plant_certificates_dates_ordered', sql`${table.validTo} > ${table.validFrom}`),
    check(
      'plant_certificates_decided_whole',
      sql`(${table.status} = 'pending_verification') = (${table.decidedAt} is null) and (${table.decidedAt} is null) = (${table.decidedBy} is null)`,
    ),
    // R-54: nobody verifies what they recorded.
    check(
      'plant_certificates_not_self_verified',
      sql`${table.status} <> 'verified' or ${table.decidedBy} <> ${table.recordedBy}`,
    ),
    check(
      'plant_certificates_rejection_reason',
      sql`(${table.status} = 'rejected') = (${table.rejectionReason} is not null)`,
    ),
    ...wshPolicies(table),
  ],
).enableRLS();

/**
 * What a material sample adds to its submittal (design material samples 2), class GRT. Every row is a
 * part of one submittal revision, not of the submittal: a draft of the next revision stays private to
 * its owner, as the revision itself does. No money column, ever.
 */
import { SAMPLE_KINDS, SAMPLE_SYSTEM_CODES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from '../../platform/database/schema/common.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { locationNodes } from '../../platform/database/schema/project-structure.js';
import { tenants } from '../../platform/database/schema/tenants.js';
import { users } from '../../platform/database/schema/users.js';
import { grtChildPolicies, grtCopyReadsOnlyPolicies } from '../../platform/grants/grt-table.js';
import {
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalRevisions,
  submittals,
} from '../document-control/submittals/submittal.schema.js';

const partColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  submittalRevisionId: uuid('submittal_revision_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').notNull(),
});

interface PartColumns {
  readonly id: AnyPgColumn;
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly submittalRevisionId: AnyPgColumn;
  readonly createdBy: AnyPgColumn;
}

/** The keys and policies every part of a revision has. */
const partOfRevision = (table: PartColumns, prefix: string) => [
  foreignKey({
    name: `${prefix}_revision_fk`,
    columns: [table.tenantId, table.projectId, table.submittalRevisionId],
    foreignColumns: [
      submittalRevisions.tenantId,
      submittalRevisions.projectId,
      submittalRevisions.id,
    ],
  }),
  foreignKey({
    name: `${prefix}_created_by_fk`,
    columns: [table.tenantId, table.createdBy],
    foreignColumns: [users.tenantId, users.id],
  }),
  ...grtChildPolicies(
    { ...table, parentId: table.submittalRevisionId },
    SUBMITTAL_REVISION_RECORD_TYPE,
  ),
  ...grtCopyReadsOnlyPolicies(table, {
    type: SUBMITTAL_REVISION_RECORD_TYPE,
    id: table.submittalRevisionId,
  }),
];

export const sampleRevisionDetails = pgTable(
  'sample_revision_details',
  {
    ...partColumns(),
    categoryCode: text('category_code').notNull(),
    systemCode: text('system_code', { enum: SAMPLE_SYSTEM_CODES }).notNull(),
    sampleKind: text('sample_kind', { enum: SAMPLE_KINDS }).notNull(),
    responsibleOrgId: uuid('responsible_org_id').notNull(),
    materialNameEn: text('material_name_en'),
    materialNameAr: text('material_name_ar'),
    manufacturer: text('manufacturer').notNull(),
    modelRef: text('model_ref').notNull(),
    colourFinish: text('colour_finish'),
    supplierName: text('supplier_name'),
    countryOfOrigin: text('country_of_origin'),
    boqItemRef: text('boq_item_ref'),
    testCertificateExpected: boolean('test_certificate_expected').notNull(),
    photosPriceFreeConfirmed: boolean('photos_price_free_confirmed').notNull(),
    relatedMasSubmittalId: uuid('related_mas_submittal_id'),
    replacesSubmittalId: uuid('replaces_submittal_id'),
    appliesProjectWide: boolean('applies_project_wide').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('sample_revision_details_revision_uq').on(table.tenantId, table.submittalRevisionId),
    foreignKey({
      name: 'sample_revision_details_responsible_fk',
      columns: [table.tenantId, table.responsibleOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'sample_revision_details_mas_fk',
      columns: [table.tenantId, table.projectId, table.relatedMasSubmittalId],
      foreignColumns: [submittals.tenantId, submittals.projectId, submittals.id],
    }),
    foreignKey({
      name: 'sample_revision_details_replaces_fk',
      columns: [table.tenantId, table.projectId, table.replacesSubmittalId],
      foreignColumns: [submittals.tenantId, submittals.projectId, submittals.id],
    }),
    check(
      'sample_revision_details_name_present',
      sql`coalesce(btrim(${table.materialNameEn}), '') <> '' or coalesce(btrim(${table.materialNameAr}), '') <> ''`,
    ),
    check('sample_revision_details_system_valid', inList(table.systemCode, SAMPLE_SYSTEM_CODES)),
    check('sample_revision_details_kind_valid', inList(table.sampleKind, SAMPLE_KINDS)),
    check('sample_revision_details_country_valid', sql`${table.countryOfOrigin} ~ '^[A-Z]{2}$'`),
    ...partOfRevision(table, 'sample_revision_details'),
  ],
).enableRLS();

export const sampleUsageLocations = pgTable(
  'sample_usage_locations',
  {
    ...partColumns(),
    locationNodeId: uuid('location_node_id').notNull(),
  },
  (table) => [
    unique('sample_usage_locations_once_uq').on(
      table.tenantId,
      table.submittalRevisionId,
      table.locationNodeId,
    ),
    foreignKey({
      name: 'sample_usage_locations_node_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    ...partOfRevision(table, 'sample_usage_locations'),
  ],
).enableRLS();

export const sampleLogEntries = pgTable(
  'sample_log_entries',
  {
    ...partColumns(),
    description: text('description').notNull(),
    receivedOn: date('received_on').notNull(),
    location: text('location').notNull(),
  },
  (table) => [
    index('sample_log_entries_revision_idx').on(
      table.tenantId,
      table.submittalRevisionId,
      table.createdAt,
    ),
    ...partOfRevision(table, 'sample_log_entries'),
  ],
).enableRLS();

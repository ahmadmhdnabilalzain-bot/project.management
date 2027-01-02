/**
 * The register of approved samples (design material samples 2.4), class WSH: every company of the
 * project reads it, so it holds copies of approved facts and no key into the review records. A GRT
 * id is held without a foreign key, which would reveal whether a hidden row exists. The database
 * takes a row only from someone who can read the approved revision it speaks of.
 */
import {
  APPROVED_SAMPLE_OUTCOMES,
  APPROVED_SAMPLE_STATUSES,
  CUSTODY_EVENT_KINDS,
  CUSTODY_PLACE_KINDS,
  SAMPLE_SYSTEM_CODES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from '../../../platform/database/schema/common.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projectScopePolicy } from '../../../platform/database/schema/progress-scope.js';
import { locationNodes } from '../../../platform/database/schema/project-structure.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { users } from '../../../platform/database/schema/users.js';

const scoped = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

const companyKey = (name: string, tenantId: AnyPgColumn, organisationId: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [tenantId, organisationId],
    foreignColumns: [organisations.tenantId, organisations.id],
  });

export const approvedSamples = pgTable(
  'approved_samples',
  {
    ...scoped(),
    submittalId: uuid('submittal_id').notNull(),
    ref: text('ref').notNull(),
    categoryCode: text('category_code').notNull(),
    systemCode: text('system_code', { enum: SAMPLE_SYSTEM_CODES }).notNull(),
    disciplineCode: text('discipline_code'),
    responsibleOrgId: uuid('responsible_org_id').notNull(),
    submittedByOrgId: uuid('submitted_by_org_id').notNull(),
    appliesProjectWide: boolean('applies_project_wide').notNull(),
    status: text('status', { enum: APPROVED_SAMPLE_STATUSES }).notNull().default('current'),
    /** The latest version. Written in the same transaction as the version itself. */
    currentVersionId: uuid('current_version_id').notNull(),
    replacesSampleId: uuid('replaces_sample_id'),
    supersededBySampleId: uuid('superseded_by_sample_id'),
    withdrawnReason: text('withdrawn_reason'),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
    withdrawnBy: uuid('withdrawn_by'),
    /** A copy of the last custody event, for the list. */
    custodyState: text('custody_state', { enum: CUSTODY_EVENT_KINDS }),
    custodyPlaceText: text('custody_place_text'),
    custodyHolderOrgId: uuid('custody_holder_org_id'),
    custodyRecordedAt: timestamp('custody_recorded_at', { withTimezone: true }),
    /** The rejected revision that ended the approval; a later approval revives such an entry. */
    endedByRevisionId: uuid('ended_by_revision_id'),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('approved_samples_key_uq').on(table.tenantId, table.projectId, table.id),
    unique('approved_samples_submittal_uq').on(table.tenantId, table.projectId, table.submittalId),
    unique('approved_samples_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('approved_samples_status_idx').on(
      table.tenantId,
      table.projectId,
      table.status,
      table.ref,
    ),
    companyKey('approved_samples_responsible_fk', table.tenantId, table.responsibleOrgId),
    companyKey('approved_samples_submitter_fk', table.tenantId, table.submittedByOrgId),
    foreignKey({
      name: 'approved_samples_replaces_fk',
      columns: [table.tenantId, table.projectId, table.replacesSampleId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }),
    foreignKey({
      name: 'approved_samples_superseded_by_fk',
      columns: [table.tenantId, table.projectId, table.supersededBySampleId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }),
    companyKey('approved_samples_holder_fk', table.tenantId, table.custodyHolderOrgId),
    check('approved_samples_status_valid', inList(table.status, APPROVED_SAMPLE_STATUSES)),
    projectScopePolicy(table),
  ],
).enableRLS();

const ofSample = (
  name: string,
  table: {
    readonly tenantId: AnyPgColumn;
    readonly projectId: AnyPgColumn;
    readonly approvedSampleId: AnyPgColumn;
  },
) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, table.approvedSampleId],
    foreignColumns: [approvedSamples.tenantId, approvedSamples.projectId, approvedSamples.id],
  });

export const approvedSampleVersions = pgTable(
  'approved_sample_versions',
  {
    ...scoped(),
    approvedSampleId: uuid('approved_sample_id').notNull(),
    versionNo: integer('version_no').notNull(),
    sourceRevisionId: uuid('source_revision_id').notNull(),
    sourceRevisionNo: integer('source_revision_no').notNull(),
    outcome: text('outcome', { enum: APPROVED_SAMPLE_OUTCOMES }).notNull(),
    outcomeLetter: text('outcome_letter').notNull(),
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull(),
    approvedOn: date('approved_on').notNull(),
    approvedByOrgId: uuid('approved_by_org_id').notNull(),
    approvedBy: uuid('approved_by').notNull(),
    materialNameEn: text('material_name_en'),
    materialNameAr: text('material_name_ar'),
    manufacturer: text('manufacturer').notNull(),
    modelRef: text('model_ref').notNull(),
    colourFinish: text('colour_finish'),
    supplierName: text('supplier_name'),
    countryOfOrigin: text('country_of_origin'),
    boqItemRef: text('boq_item_ref'),
    specSection: text('spec_section'),
  },
  (table) => [
    unique('approved_sample_versions_no_uq').on(
      table.tenantId,
      table.approvedSampleId,
      table.versionNo,
    ),
    unique('approved_sample_versions_revision_uq').on(table.tenantId, table.sourceRevisionId),
    ofSample('approved_sample_versions_sample_fk', table),
    companyKey('approved_sample_versions_approver_org_fk', table.tenantId, table.approvedByOrgId),
    foreignKey({
      name: 'approved_sample_versions_approver_fk',
      columns: [table.tenantId, table.approvedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check(
      'approved_sample_versions_outcome_valid',
      inList(table.outcome, APPROVED_SAMPLE_OUTCOMES),
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

export const approvedSampleAreas = pgTable(
  'approved_sample_areas',
  {
    ...scoped(),
    approvedSampleId: uuid('approved_sample_id').notNull(),
    locationNodeId: uuid('location_node_id').notNull(),
  },
  (table) => [
    unique('approved_sample_areas_once_uq').on(
      table.tenantId,
      table.approvedSampleId,
      table.locationNodeId,
    ),
    ofSample('approved_sample_areas_sample_fk', table),
    foreignKey({
      name: 'approved_sample_areas_node_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    projectScopePolicy(table),
  ],
).enableRLS();

export const sampleCustodyEvents = pgTable(
  'sample_custody_events',
  {
    ...scoped(),
    approvedSampleId: uuid('approved_sample_id').notNull(),
    seq: integer('seq').notNull(),
    eventKind: text('event_kind', { enum: CUSTODY_EVENT_KINDS }).notNull(),
    placeKind: text('place_kind', { enum: CUSTODY_PLACE_KINDS }),
    placeText: text('place_text'),
    placeLocationNodeId: uuid('place_location_node_id'),
    holderOrgId: uuid('holder_org_id').notNull(),
    note: text('note'),
    recordedBy: uuid('recorded_by').notNull(),
  },
  (table) => [
    unique('sample_custody_events_seq_uq').on(table.tenantId, table.approvedSampleId, table.seq),
    ofSample('sample_custody_events_sample_fk', table),
    companyKey('sample_custody_events_holder_fk', table.tenantId, table.holderOrgId),
    foreignKey({
      name: 'sample_custody_events_node_fk',
      columns: [table.tenantId, table.projectId, table.placeLocationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    foreignKey({
      name: 'sample_custody_events_recorder_fk',
      columns: [table.tenantId, table.recordedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('sample_custody_events_kind_valid', inList(table.eventKind, CUSTODY_EVENT_KINDS)),
    check('sample_custody_events_place_valid', inList(table.placeKind, CUSTODY_PLACE_KINDS)),
    check(
      'sample_custody_events_place_whole',
      sql`(${table.placeKind} is null) = (${table.placeText} is null)`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

/**
 * The register of departures from the specification (design variations §4.2). The register row is
 * WSH and holds no money; the cost effect is a CON sibling under the contract it falls on.
 */
import {
  DEVIATION_CATEGORIES,
  DEVIATION_SEVERITIES,
  DEVIATION_SOURCE_KINDS,
  DEVIATION_STATUSES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../../platform/database/schema/common.js';
import { participants } from '../../../../platform/database/schema/participants.js';
import { locationNodes } from '../../../../platform/database/schema/project-structure.js';
import {
  conContractParty,
  conMoneySide,
  contract,
  tenantProjectScope,
} from '../../../contracts/index.js';
import { employerPolicyWrites } from '../../persistence/policies.js';
import { variation } from '../../persistence/schema.js';
import { DEVIATION_DECISIONS } from '../domain/types.js';
import {
  contractorCostInsert,
  contractorCostUpdate,
  mirrorReadByParties,
  ownNameOnDeviation,
  raisedByParty,
  onVisibleDeviation,
  raiserOrPartyUpdates,
} from './policies.js';

const createdAt = (name = 'created_at') =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const deviation = pgTable(
  'deviations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** The main contract: its parties review, and its policy says when the owner decides. */
    contractId: uuid('contract_id').notNull(),
    contractKind: text('contract_kind').notNull().default('main'),
    ref: text('ref'),
    sourceKind: text('source_kind').notNull(),
    /** A record of another module; no foreign key, and one deviation for one finding. */
    sourceRecordId: uuid('source_record_id'),
    sourceRevisionNo: integer('source_revision_no'),
    specSectionRef: text('spec_section_ref'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    description: text('description').notNull().default(''),
    lang: text('lang').notNull(),
    category: text('category').notNull(),
    severity: text('severity').notNull(),
    affectsAuthorityApproval: boolean('affects_authority_approval').notNull().default(false),
    status: text('status').notNull().default('raised'),
    /** That a cost effect exists; never its size. */
    hasCost: boolean('has_cost').notNull().default(false),
    ownerApprovalRequired: boolean('owner_approval_required'),
    decision: text('decision'),
    conditions: text('conditions'),
    conditionsMetAt: timestamp('conditions_met_at', { withTimezone: true }),
    noAdjustmentReason: text('no_adjustment_reason'),
    /** Why it was withdrawn or marked a duplicate. */
    endReason: text('end_reason'),
    resultingVariationId: uuid('resulting_variation_id'),
    disciplineCode: text('discipline_code'),
    locationNodeId: uuid('location_node_id'),
    raisedByOrgId: uuid('raised_by_org_id').notNull(),
    raisedByParticipantId: uuid('raised_by_participant_id').notNull(),
    workflowInstanceId: uuid('workflow_instance_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: createdAt('updated_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('deviations_tenant_contract_id_uq').on(table.tenantId, table.contractId, table.id),
    uniqueIndex('deviations_ref_uq')
      .on(table.tenantId, table.projectId, table.ref)
      .where(sql`${table.ref} is not null`),
    index('deviations_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('deviations_location_idx').on(table.tenantId, table.projectId, table.locationNodeId),
    check('deviations_contract_kind_main', sql`${table.contractKind} = 'main'`),
    check(
      'deviations_title_given',
      sql`coalesce(btrim(${table.titleEn}), '') <> '' or coalesce(btrim(${table.titleAr}), '') <> ''`,
    ),
    check('deviations_lang_valid', inList(table.lang, ['en', 'ar'])),
    check('deviations_source_kind_valid', inList(table.sourceKind, DEVIATION_SOURCE_KINDS)),
    check('deviations_category_valid', inList(table.category, DEVIATION_CATEGORIES)),
    check('deviations_severity_valid', inList(table.severity, DEVIATION_SEVERITIES)),
    check('deviations_status_valid', inList(table.status, DEVIATION_STATUSES)),
    check('deviations_decision_valid', inList(table.decision, DEVIATION_DECISIONS)),
    check(
      'deviations_mismatch_has_place',
      sql`${table.sourceKind} <> 'sample_mismatch' or ${table.locationNodeId} is not null`,
    ),
    check(
      'deviations_conditions_stated',
      sql`${table.decision} is distinct from 'accepted_with_conditions' or coalesce(btrim(${table.conditions}), '') <> ''`,
    ),
    check('deviations_row_version_positive', sql`${table.rowVersion} >= 1`),
    foreignKey({
      name: 'deviations_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'deviations_contract_kind_fk',
      columns: [table.tenantId, table.contractId, table.contractKind],
      foreignColumns: [contract.tenantId, contract.id, contract.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'deviations_variation_fk',
      columns: [table.tenantId, table.contractId, table.resultingVariationId],
      foreignColumns: [variation.tenantId, variation.contractId, variation.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'deviations_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'deviations_raised_by_fk',
      columns: [table.tenantId, table.projectId, table.raisedByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    ownNameOnDeviation(table),
    raisedByParty(table),
    raiserOrPartyUpdates(table),
  ],
).enableRLS();

export const deviationCommercial = pgTable(
  'deviation_commercial',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    deviationId: uuid('deviation_id').notNull(),
    currency: text('currency').notNull(),
    /** Signed: a saving is negative. */
    costImpactMinor: bigint('cost_impact_minor', { mode: 'bigint' }).notNull(),
    contractorShareMinor: bigint('contractor_share_minor', { mode: 'bigint' }),
    notes: text('notes').notNull().default(''),
    /** Hashed with the cost when the owner signs, so that the hash gives no amount away. */
    signingSalt: uuid('signing_salt').notNull().defaultRandom(),
    updatedByParticipantId: uuid('updated_by_participant_id').notNull(),
    updatedAt: createdAt('updated_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({ name: 'deviation_commercial_pk', columns: [table.tenantId, table.deviationId] }),
    check('deviation_commercial_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    foreignKey({
      name: 'deviation_commercial_deviation_fk',
      columns: [table.tenantId, table.contractId, table.deviationId],
      foreignColumns: [deviation.tenantId, deviation.contractId, deviation.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    onVisibleDeviation(table),
    contractorCostInsert(table),
    contractorCostUpdate(table),
  ],
).enableRLS();

/**
 * What of a contract's approval policy says who decides a deviation, and no money: the consultant
 * who starts an assessment may not read the policy itself. Written only by the trigger that follows
 * `contract_approval_policies`. No row: the owner decides.
 */
export const deviationOwnerRule = pgTable(
  'deviation_owner_rules',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    ownerAlways: boolean('owner_always').notNull(),
    reservedSeverities: text('reserved_severities').array().notNull(),
  },
  (table) => [
    primaryKey({ name: 'deviation_owner_rules_pk', columns: [table.tenantId, table.contractId] }),
    foreignKey({
      name: 'deviation_owner_rules_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    check(
      'deviation_owner_rules_severities_valid',
      sql`${table.reservedSeverities} <@ array['minor', 'major', 'critical']::text[]`,
    ),
    tenantProjectScope(table),
    mirrorReadByParties(table),
    ...employerPolicyWrites(table),
  ],
).enableRLS();

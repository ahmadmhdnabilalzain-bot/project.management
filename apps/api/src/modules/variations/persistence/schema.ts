/**
 * Variations (design variations §3.2 and §3.5). `variations` is the register and holds no money.
 * `variation_commercial`, `variation_cost_entries` and `contract_approval_policies` are CON and hold
 * all of it. Column grants, the flag and immutability triggers are in the migration.
 */
import {
  EARLY_WARNING_RECIPIENTS,
  VALUATION_BASES,
  VARIATION_CAUSES,
  VARIATION_ORIGINS,
  VARIATION_STATUSES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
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
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { locationNodes } from '../../../platform/database/schema/project-structure.js';
import { participants } from '../../../platform/database/schema/participants.js';
import {
  conContractParty,
  conMoneySide,
  contract,
  tenantProjectScope,
} from '../../contracts/index.js';
import {
  contractorInserts,
  contractorPriceInsert,
  contractorPriceUpdate,
  draftIsPrivate,
  employerPolicyWrites,
  onVisibleVariation,
  ownNameOnEntry,
  workingEntriesArePrivate,
  workingPriceIsPrivate,
  partyUpdates,
  readByItsPeople,
} from './policies.js';

const createdAt = (name = 'created_at') =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const variation = pgTable(
  'variations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    /** Only a main contract has a register row: a subcontract's variation is private (§3.4). */
    contractKind: text('contract_kind').notNull().default('main'),
    ref: text('ref'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    description: text('description').notNull().default(''),
    lang: text('lang').notNull(),
    origin: text('origin').notNull(),
    cause: text('cause').notNull(),
    status: text('status').notNull().default('draft'),
    /** That a price exists; never its size. */
    hasCost: boolean('has_cost').notNull().default(false),
    timeEffectDaysClaimed: integer('time_effect_days_claimed'),
    affectsCompletion: boolean('affects_completion').notNull().default(false),
    disciplineCode: text('discipline_code'),
    locationNodeId: uuid('location_node_id'),
    awarenessDate: date('awareness_date'),
    earlyWarningServedOn: date('early_warning_served_on'),
    earlyWarningServedTo: text('early_warning_served_to'),
    ownerApprovalRequired: boolean('owner_approval_required'),
    raisedByOrgId: uuid('raised_by_org_id').notNull(),
    raisedByParticipantId: uuid('raised_by_participant_id').notNull(),
    /** From then on every party of the project reads the row. */
    sharedAt: timestamp('shared_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** The engine instance of the latest round. */
    workflowInstanceId: uuid('workflow_instance_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: createdAt('updated_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('variations_tenant_id_uq').on(table.tenantId, table.id),
    unique('variations_tenant_contract_id_uq').on(table.tenantId, table.contractId, table.id),
    uniqueIndex('variations_ref_uq')
      .on(table.tenantId, table.projectId, table.ref)
      .where(sql`${table.ref} is not null`),
    index('variations_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    check('variations_contract_kind_main', sql`${table.contractKind} = 'main'`),
    check(
      'variations_title_given',
      sql`coalesce(btrim(${table.titleEn}), '') <> '' or coalesce(btrim(${table.titleAr}), '') <> ''`,
    ),
    check('variations_lang_valid', inList(table.lang, ['en', 'ar'])),
    check('variations_origin_valid', inList(table.origin, VARIATION_ORIGINS)),
    check('variations_cause_valid', inList(table.cause, VARIATION_CAUSES)),
    check('variations_status_valid', inList(table.status, VARIATION_STATUSES)),
    check(
      'variations_served_to_valid',
      inList(table.earlyWarningServedTo, EARLY_WARNING_RECIPIENTS),
    ),
    check(
      'variations_served_to_named',
      sql`${table.earlyWarningServedOn} is null or ${table.earlyWarningServedTo} is not null`,
    ),
    check(
      'variations_shared_unless_draft',
      sql`${table.status} in ('draft', 'withdrawn') or ${table.sharedAt} is not null`,
    ),
    check(
      'variations_approved_is_dated',
      sql`(${table.status} = 'approved') = (${table.decidedAt} is not null)`,
    ),
    check('variations_row_version_positive', sql`${table.rowVersion} >= 1`),
    foreignKey({
      name: 'variations_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'variations_contract_kind_fk',
      columns: [table.tenantId, table.contractId, table.contractKind],
      foreignColumns: [contract.tenantId, contract.id, contract.kind],
    }).onDelete('restrict'),
    index('variations_location_idx').on(table.tenantId, table.projectId, table.locationNodeId),
    foreignKey({
      name: 'variations_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'variations_raised_by_fk',
      columns: [table.tenantId, table.projectId, table.raisedByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    draftIsPrivate(table),
    readByItsPeople(table),
    contractorInserts(table),
    partyUpdates(table),
  ],
).enableRLS();

export const variationCommercial = pgTable(
  'variation_commercial',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    variationId: uuid('variation_id').notNull(),
    currency: text('currency').notNull(),
    /** Signed: a net omission is negative. */
    estimatedMinor: bigint('estimated_minor', { mode: 'bigint' }),
    quotedMinor: bigint('quoted_minor', { mode: 'bigint' }),
    valuationBasis: text('valuation_basis'),
    justification: text('justification').notNull().default(''),
    updatedByParticipantId: uuid('updated_by_participant_id').notNull(),
    updatedAt: createdAt('updated_at'),
    rowVersion: integer('row_version').notNull().default(1),
    /**
     * Part of what an approval signs. Every party reads the hash of the signed fields; without a
     * value that only the money side reads, a company could guess the amount by trying numbers.
     */
    signingSalt: uuid('signing_salt').notNull().defaultRandom(),
  },
  (table) => [
    primaryKey({ name: 'variation_commercial_pk', columns: [table.tenantId, table.variationId] }),
    check('variation_commercial_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check('variation_commercial_basis_valid', inList(table.valuationBasis, VALUATION_BASES)),
    foreignKey({
      name: 'variation_commercial_variation_fk',
      columns: [table.tenantId, table.contractId, table.variationId],
      foreignColumns: [variation.tenantId, variation.contractId, variation.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    onVisibleVariation(table),
    workingPriceIsPrivate(table),
    contractorPriceInsert(table),
    contractorPriceUpdate(table),
  ],
).enableRLS();

/** Insert-only: every figure that was sent, so that a dispute can be followed. */
export const variationCostEntry = pgTable(
  'variation_cost_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    variationId: uuid('variation_id').notNull(),
    cycleNo: integer('cycle_no').notNull(),
    kind: text('kind').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    enteredByParticipantId: uuid('entered_by_participant_id').notNull(),
    enteredAt: createdAt('entered_at'),
  },
  (table) => [
    index('variation_cost_entries_variation_idx').on(table.tenantId, table.variationId),
    check(
      'variation_cost_entries_kind_valid',
      inList(table.kind, ['estimate', 'quotation', 'revised_quotation']),
    ),
    check('variation_cost_entries_cycle_positive', sql`${table.cycleNo} >= 1`),
    foreignKey({
      name: 'variation_cost_entries_variation_fk',
      columns: [table.tenantId, table.contractId, table.variationId],
      foreignColumns: [variation.tenantId, variation.contractId, variation.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    onVisibleVariation(table),
    workingEntriesArePrivate(table),
    ownNameOnEntry(table),
    contractorPriceInsert(table),
  ],
).enableRLS();

/** When the owner's approval is needed under one contract (§3.5). No row: always. */
export const contractApprovalPolicy = pgTable(
  'contract_approval_policies',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    currency: text('currency').notNull(),
    engineerAuthorityMinor: bigint('engineer_authority_minor', { mode: 'bigint' }),
    ownerReservedCauses: text('owner_reserved_causes').array().notNull().default([]),
    ownerReservedDeviationSeverities: text('owner_reserved_deviation_severities')
      .array()
      .notNull()
      .default([]),
    ownerApprovalAlways: boolean('owner_approval_always').notNull().default(true),
    setByParticipantId: uuid('set_by_participant_id').notNull(),
    updatedAt: createdAt('updated_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({
      name: 'contract_approval_policies_pk',
      columns: [table.tenantId, table.contractId],
    }),
    check('contract_approval_policies_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      'contract_approval_policies_authority_not_negative',
      sql`${table.engineerAuthorityMinor} is null or ${table.engineerAuthorityMinor} >= 0`,
    ),
    foreignKey({
      name: 'contract_approval_policies_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    ...employerPolicyWrites(table),
  ],
).enableRLS();

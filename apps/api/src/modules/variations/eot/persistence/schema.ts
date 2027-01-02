/**
 * Extension of time (design variations-and-deviations §6.1). Time only: a cost is `has_cost` and
 * nothing else in R1 (L-062). Column grants and the history triggers are in the migration.
 */
import {
  BLOCKER_CAUSE_CLASSES,
  EARLY_WARNING_RECIPIENTS,
  EOT_LINK_RELATIONS,
  EOT_NEUTRAL_CAUSES,
  EOT_STATUSES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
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
import { inList, tenantIdColumn } from '../../../../platform/database/schema/common.js';
import { participants } from '../../../../platform/database/schema/participants.js';
import { contract, tenantProjectScope } from '../../../contracts/index.js';
import { variation } from '../../persistence/schema.js';
import { claimPolicies, linkPolicies } from './policies.js';

const createdAt = (name = 'created_at') =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const eotClaim = pgTable(
  'eot_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    contractKind: text('contract_kind').notNull().default('main'),
    ref: text('ref'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    status: text('status').notNull().default('draft'),
    causeParty: text('cause_party').notNull(),
    neutralCause: text('neutral_cause'),
    daysClaimed: integer('days_claimed'),
    /** The consultant's figure, then what the owner's acceptance makes of it. */
    daysDetermined: integer('days_determined'),
    daysAccepted: integer('days_accepted'),
    noticeServedOn: date('notice_served_on'),
    noticeServedTo: text('notice_served_to'),
    noticeClauseRef: text('notice_clause_ref'),
    entitlementClauseRef: text('entitlement_clause_ref'),
    climaticDataRef: text('climatic_data_ref'),
    hasCost: boolean('has_cost').notNull().default(false),
    ownerAcceptanceRequired: boolean('owner_acceptance_required'),
    workflowInstanceId: uuid('workflow_instance_id'),
    raisedByOrgId: uuid('raised_by_org_id').notNull(),
    raisedByParticipantId: uuid('raised_by_participant_id').notNull(),
    /** From then on every party of the project reads the row. */
    sharedAt: timestamp('shared_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: createdAt('updated_at'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('eot_claims_tenant_id_uq').on(table.tenantId, table.id),
    unique('eot_claims_tenant_contract_id_uq').on(table.tenantId, table.contractId, table.id),
    uniqueIndex('eot_claims_ref_uq')
      .on(table.tenantId, table.contractId, table.ref)
      .where(sql`${table.ref} is not null`),
    index('eot_claims_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    check('eot_claims_contract_kind_main', sql`${table.contractKind} = 'main'`),
    check(
      'eot_claims_title_given',
      sql`coalesce(btrim(${table.titleEn}), '') <> '' or coalesce(btrim(${table.titleAr}), '') <> ''`,
    ),
    check('eot_claims_status_valid', inList(table.status, EOT_STATUSES)),
    check('eot_claims_cause_valid', inList(table.causeParty, BLOCKER_CAUSE_CLASSES)),
    check('eot_claims_neutral_valid', inList(table.neutralCause, EOT_NEUTRAL_CAUSES)),
    check(
      'eot_claims_neutral_named',
      sql`(${table.causeParty} = 'neutral') = (${table.neutralCause} is not null)`,
    ),
    check(
      'eot_claims_days_valid',
      sql`${table.daysClaimed} between 1 and 3650 and ${table.daysDetermined} between 0 and 3650 and ${table.daysAccepted} between 0 and 3650`,
    ),
    check('eot_claims_served_to_valid', inList(table.noticeServedTo, EARLY_WARNING_RECIPIENTS)),
    check(
      'eot_claims_clause_named',
      sql`${table.noticeServedOn} is null or coalesce(btrim(${table.noticeClauseRef}), '') <> ''`,
    ),
    check(
      'eot_claims_served_to_named',
      sql`${table.noticeServedOn} is null or ${table.noticeServedTo} is not null`,
    ),
    check(
      'eot_claims_shared_unless_draft',
      sql`${table.status} in ('draft', 'withdrawn') or ${table.sharedAt} is not null`,
    ),
    check('eot_claims_row_version_positive', sql`${table.rowVersion} >= 1`),
    foreignKey({
      name: 'eot_claims_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'eot_claims_contract_kind_fk',
      columns: [table.tenantId, table.contractId, table.contractKind],
      foreignColumns: [contract.tenantId, contract.id, contract.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'eot_claims_raised_by_fk',
      columns: [table.tenantId, table.projectId, table.raisedByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    ...claimPolicies(table),
  ],
).enableRLS();

/** The variations a claim rests on. Both ends are of one contract, which the keys hold. */
export const eotClaimVariationLink = pgTable(
  'eot_claim_variation_links',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    eotClaimId: uuid('eot_claim_id').notNull(),
    variationId: uuid('variation_id').notNull(),
    relation: text('relation').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      name: 'eot_claim_variation_links_pk',
      columns: [table.tenantId, table.eotClaimId, table.variationId],
    }),
    index('eot_claim_variation_links_variation_idx').on(table.tenantId, table.variationId),
    check('eot_claim_variation_links_relation_valid', inList(table.relation, EOT_LINK_RELATIONS)),
    foreignKey({
      name: 'eot_claim_variation_links_claim_fk',
      columns: [table.tenantId, table.contractId, table.eotClaimId],
      foreignColumns: [eotClaim.tenantId, eotClaim.contractId, eotClaim.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'eot_claim_variation_links_variation_fk',
      columns: [table.tenantId, table.contractId, table.variationId],
      foreignColumns: [variation.tenantId, variation.contractId, variation.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    ...linkPolicies(table),
  ],
).enableRLS();

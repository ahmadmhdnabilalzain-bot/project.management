import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { contract } from '../../../../modules/contracts/persistence/schema.js';
import { actorForeignKeys } from '../actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../common.js';
import { currentProjectId } from '../current-scope.js';
import { currentTenantId } from '../current-tenant.js';
import { participants } from '../participants.js';
import { projects } from '../projects.js';
import { bidderReadsTender } from './bidder-policies.js';

/** The kinds the owner tenders (L-045, L-049). The employer is the developer. */
export const OWNER_TENDER_KINDS = ['main_contract', 'mep_contract'] as const;
export const TENDER_KINDS = [...OWNER_TENDER_KINDS, 'subcontract'] as const;
export const TENDER_STATUSES = ['draft', 'issued', 'closed', 'technical_opened', 'opened'] as const;
export const ENVELOPE_MODES = ['single', 'two_envelope'] as const;
export const EVALUATION_METHODS = ['lowest_compliant', 'weighted'] as const;
export const CONTRACT_FORMS = ['fidic_red', 'fidic_yellow', 'fidic_silver_epc', 'bespoke'] as const;
export const TENDER_PARTY_ROLES = ['employer', 'runner', 'pmc', 'pqs', 'evaluator'] as const;

const pmTenderParty = pgRole('pm_tender_party').existing();
const pmSeal = pgRole('pm_seal').existing();

/** Milliseconds, as a list cursor carries them. */
const stamped = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const scoped = (table: {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly projectId: Parameters<typeof sql>[1];
}) => sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

/** The participant acts now: a removed or record-only company reaches no tender. */
export const participantIn = (statuses: string) =>
  sql.raw(
    `exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in (${statuses}) and p.access_mode = 'user' and p.deleted_at is null)`,
  );

/**
 * A tender header (design `docs/design/tender.md` section 4.4). Class TND: only the participants
 * in `tender_party` learn that it exists. No money: amounts live in CON tables.
 */
export const tenders = pgTable(
  'tenders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').notNull(),
    /** The main contract a subcontract will sit under. Only a subcontract tender has one. */
    parentContractId: uuid('parent_contract_id'),
    /**
     * Who will sign the contract of an owner tender: its developer. A subcontract tender has none
     * here, because its employer is the main contractor that creates it.
     */
    employerParticipantId: uuid('employer_participant_id'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    scopeLabel: text('scope_label'),
    status: text('status').notNull().default('draft'),
    /** Given at issue. A subcontract tender has none yet: a shared series would count them. */
    ref: text('ref'),
    issuedAt: stamped('issued_at'),
    // What the tender asks of its bidders (design 4.4). Free to change while it is a draft.
    envelopeMode: text('envelope_mode', { enum: ENVELOPE_MODES }).notNull().default('single'),
    evaluationMethod: text('evaluation_method', { enum: EVALUATION_METHODS })
      .notNull()
      .default('lowest_compliant'),
    weightTechnicalPct: integer('weight_technical_pct'),
    weightCommercialPct: integer('weight_commercial_pct'),
    clarificationDeadline: stamped('clarification_deadline'),
    bidDeadline: stamped('bid_deadline'),
    bidValidityDays: integer('bid_validity_days'),
    bidSecurityRequired: boolean('bid_security_required').notNull().default(false),
    bidSecurityPct: numeric('bid_security_pct', { precision: 5, scale: 2, mode: 'number' }),
    bidSecurityValidityDays: integer('bid_security_validity_days'),
    minBidders: integer('min_bidders').notNull().default(1),
    acknowledgementRequired: boolean('acknowledgement_required').notNull().default(true),
    contractForm: text('contract_form', { enum: CONTRACT_FORMS }),
    ...actorColumns(),
    createdAt: stamped('created_at').notNull().defaultNow(),
    updatedAt: stamped('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('tenders_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: 'tenders_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'tenders_parent_contract_fk',
      columns: [table.tenantId, table.projectId, table.parentContractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }),
    foreignKey({
      name: 'tenders_employer_fk',
      columns: [table.tenantId, table.projectId, table.employerParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    ...actorForeignKeys(table, 'tenders'),
    uniqueIndex('tenders_ref_uq').on(table.tenantId, table.projectId, table.ref),
    check(
      'tenders_issued_at_by_status',
      sql`(${table.status} = 'draft') = (${table.issuedAt} is null)`,
    ),
    check('tenders_kind_valid', inList(table.kind, TENDER_KINDS)),
    check('tenders_status_valid', inList(table.status, TENDER_STATUSES)),
    check(
      'tenders_parent_contract_by_kind',
      sql`(${table.kind} = 'subcontract') = (${table.parentContractId} is not null)`,
    ),
    check(
      'tenders_employer_by_kind',
      sql`(${table.kind} = 'subcontract') = (${table.employerParticipantId} is null)`,
    ),
    check('tenders_envelope_mode_valid', inList(table.envelopeMode, ENVELOPE_MODES)),
    check('tenders_evaluation_method_valid', inList(table.evaluationMethod, EVALUATION_METHODS)),
    check('tenders_contract_form_valid', inList(table.contractForm, CONTRACT_FORMS)),
    check(
      'tenders_weights_together',
      sql`(${table.weightTechnicalPct} is null) = (${table.weightCommercialPct} is null)`,
    ),
    check(
      'tenders_weights_sum',
      sql`${table.weightTechnicalPct} + ${table.weightCommercialPct} = 100 and least(${table.weightTechnicalPct}, ${table.weightCommercialPct}) >= 0`,
    ),
    check(
      'tenders_deadlines_in_order',
      sql`${table.clarificationDeadline} <= ${table.bidDeadline}`,
    ),
    check('tenders_bid_validity_positive', sql`${table.bidValidityDays} > 0`),
    check('tenders_bid_security_pct_range', sql`${table.bidSecurityPct} between 0.01 and 100`),
    check('tenders_bid_security_days_positive', sql`${table.bidSecurityValidityDays} > 0`),
    check('tenders_min_bidders_positive', sql`${table.minBidders} >= 1`),
    check('tenders_title_present', sql`num_nonnulls(${table.titleEn}, ${table.titleAr}) > 0`),
    check('tenders_title_en_length', sql`char_length(${table.titleEn}) between 1 and 200`),
    check('tenders_title_ar_length', sql`char_length(${table.titleAr}) between 1 and 200`),
    check('tenders_scope_label_length', sql`char_length(${table.scopeLabel}) between 1 and 80`),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scoped(table),
      withCheck: scoped(table),
    }),
    pgPolicy('tender_membership', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: sql`is_tender_member(${table.id}) and ${participantIn(`'active', 'suspended'`)}`,
    }),
    pgPolicy('tender_membership_write', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`is_tender_member(${table.id}) and ${participantIn(`'active'`)}`,
      withCheck: sql`is_tender_member(${table.id}) and ${participantIn(`'active'`)}`,
    }),
    bidderReadsTender(table),
    // The sealing functions lock the tender and read its deadline. An update policy is what
    // `FOR UPDATE` needs; they change nothing.
    pgPolicy('seal_read', {
      for: 'select',
      to: pmSeal,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.id} = nullif(current_setting('app.tender_id', true), '')::uuid`,
    }),
    pgPolicy('seal_lock', {
      for: 'update',
      to: pmSeal,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.id} = nullif(current_setting('app.tender_id', true), '')::uuid`,
      // The changes they may make: `close_due_tender()` closing it, `write_opened_rows()` opening it.
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.status} in ('closed', 'technical_opened', 'opened')`,
    }),
    // The closing job lists the tenders whose time has come, across projects, ids only.
    pgPolicy('tender_due_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} = 'issued' and ${table.bidDeadline} <= now()`,
    }),
    // The definer functions of the bidder's routes; they choose the rows they answer with.
    pgPolicy('definer_read', {
      for: 'select',
      to: pmTenderParty,
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

/**
 * Who is on a tender. Written only by the database (a definer trigger on `tenders`), read by
 * members through `is_tender_member`, which runs as `pm_tender_party` so that the policy does
 * not ask itself.
 */
export const tenderParty = pgTable(
  'tender_party',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    tenderId: uuid('tender_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    role: text('role').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'tender_party_pk',
      columns: [table.tenantId, table.tenderId, table.participantId, table.role],
    }),
    // Where a list starts: the tenders of one participant.
    index('tender_party_participant_idx').on(table.tenantId, table.participantId, table.tenderId),
    foreignKey({
      name: 'tender_party_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    foreignKey({
      name: 'tender_party_participant_fk',
      columns: [table.tenantId, table.projectId, table.participantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    check('tender_party_role_valid', inList(table.role, TENDER_PARTY_ROLES)),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scoped(table),
      withCheck: scoped(table),
    }),
    pgPolicy('tender_membership', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: sql`is_tender_member(${table.tenderId}) and ${participantIn(`'active', 'suspended'`)}`,
      withCheck: sql`is_tender_member(${table.tenderId}) and ${participantIn(`'active'`)}`,
    }),
    // The opening checks who confirmed against who is on the tender.
    pgPolicy('seal_read', {
      for: 'select',
      to: pmSeal,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid`,
    }),
    pgPolicy('definer_scope', {
      for: 'all',
      to: pmTenderParty,
      using: scoped(table),
      withCheck: scoped(table),
    }),
  ],
).enableRLS();

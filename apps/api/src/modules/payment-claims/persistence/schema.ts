/**
 * The payment claim tracker (spec 05 section 5.0, `docs/design/payment-claim-tracker.md`).
 *
 * `payment_claim`, its steps and its notices are GRT: the companies granted the claim read them,
 * and they hold no amount. `payment_claim_amount` is PRV, owned by the contractor that raised the
 * claim: no other company reads it, whatever its grant (L-062).
 */
import { PAYMENT_CLAIM_STAGES, PAYMENT_CLAIM_STEP_KINDS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtChildPolicies, grtPolicies } from '../../../platform/grants/grt-table.js';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';

export const PAYMENT_CLAIM_RECORD_TYPE = 'payment_claim';

export const paymentClaim = pgTable(
  'payment_claim',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    /** The contractor that raised it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    claimNo: integer('claim_no').notNull(),
    periodFrom: date('period_from').notNull(),
    periodTo: date('period_to').notNull(),
    stage: text('stage').notNull().default('draft'),
    dueOn: date('due_on'),
    paidOn: date('paid_on'),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_claim_number_uq').on(table.tenantId, table.contractId, table.claimNo),
    unique('payment_claim_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('payment_claim_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    foreignKey({
      name: 'payment_claim_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_claim_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('payment_claim_number_positive', sql`${table.claimNo} >= 1`),
    check('payment_claim_period_ordered', sql`${table.periodFrom} <= ${table.periodTo}`),
    check('payment_claim_stage_valid', inList(table.stage, PAYMENT_CLAIM_STAGES)),
    check(
      'payment_claim_paid_has_date',
      sql`(${table.stage} = 'paid') = (${table.paidOn} is not null)`,
    ),
    // The hourly job lists the claims whose day is coming, across companies, with no other column.
    pgPolicy('claim_due_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.stage} not in ('draft', 'paid') and ${table.dueOn} is not null`,
    }),
    ...grtPolicies(table, PAYMENT_CLAIM_RECORD_TYPE),
  ],
).enableRLS();

const claimPart = {
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  claimId: uuid('claim_id').notNull(),
};

/** One row for each thing done to a claim. Never changed and never removed. */
export const paymentClaimStep = pgTable(
  'payment_claim_step',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...claimPart,
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    stageFrom: text('stage_from'),
    stageTo: text('stage_to').notNull(),
    actorOrgId: uuid('actor_org_id').notNull(),
    actorUserId: uuid('actor_user_id').notNull(),
    note: text('note'),
    /** The due date as this step left it. */
    dueOn: date('due_on'),
    /** The step a correction takes back. */
    correctsSeq: integer('corrects_seq'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_claim_step_seq_uq').on(table.tenantId, table.claimId, table.seq),
    foreignKey({
      name: 'payment_claim_step_claim_fk',
      columns: [table.tenantId, table.projectId, table.claimId],
      foreignColumns: [paymentClaim.tenantId, paymentClaim.projectId, paymentClaim.id],
    }).onDelete('restrict'),
    check('payment_claim_step_kind_valid', inList(table.kind, PAYMENT_CLAIM_STEP_KINDS)),
    check('payment_claim_step_note_length', sql`length(${table.note}) <= 500`),
    ...grtChildPolicies({ ...table, parentId: table.claimId }, PAYMENT_CLAIM_RECORD_TYPE),
  ],
).enableRLS();

/** A notice that was sent, so that it is sent once for a due date. */
export const paymentClaimNotice = pgTable(
  'payment_claim_notice',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...claimPart,
    reminder: text('reminder').notNull(),
    dueOn: date('due_on').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_claim_notice_once_uq').on(
      table.tenantId,
      table.claimId,
      table.reminder,
      table.dueOn,
    ),
    foreignKey({
      name: 'payment_claim_notice_claim_fk',
      columns: [table.tenantId, table.projectId, table.claimId],
      foreignColumns: [paymentClaim.tenantId, paymentClaim.projectId, paymentClaim.id],
    }).onDelete('restrict'),
    check('payment_claim_notice_reminder_valid', inList(table.reminder, ['due_soon', 'late'])),
    // So that the job lists only what was not sent: ids, the kind and the date.
    pgPolicy('claim_notice_for_tick', { for: 'select', to: 'pm_timer', using: sql`true` }),
    ...grtChildPolicies({ ...table, parentId: table.claimId }, PAYMENT_CLAIM_RECORD_TYPE),
  ],
).enableRLS();

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

/**
 * The claimed amount. Its claimant column is tied to the claim's by the foreign key, so a company
 * can write an amount only on a claim it raised. No other table holds it or anything from it.
 */
export const paymentClaimAmount = pgTable(
  'payment_claim_amount',
  {
    claimId: uuid('claim_id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    currency: text('currency').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('payment_claim_amount_owner_idx').on(table.tenantId, table.projectId, table.ownerOrgId),
    foreignKey({
      name: 'payment_claim_amount_claim_fk',
      columns: [table.tenantId, table.projectId, table.claimId, table.ownerOrgId],
      foreignColumns: [
        paymentClaim.tenantId,
        paymentClaim.projectId,
        paymentClaim.id,
        paymentClaim.ownerOrgId,
      ],
    }).onDelete('restrict'),
    check('payment_claim_amount_not_negative', sql`${table.amountMinor} >= 0`),
    check('payment_claim_amount_currency', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: own,
      withCheck: own,
    }),
  ],
).enableRLS();

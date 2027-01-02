/**
 * Subcontract terms and back-charges (`docs/design/commercial.md`, C-6). Both are the money of a
 * subcontract: CON, read by its money side, which in practice is the main contractor, because a
 * subcontractor has no login (L-055, L-061). Only an active employer of the subcontract writes.
 * Nothing is deleted; terms are insert-only, so a correction is a new version.
 */
import { BACK_CHARGE_STATUSES, SUBCONTRACT_PRICING, SUBCONTRACT_TEXT_MAX } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
  unique,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  activeEmployerOf,
  conContractParty,
  conMoneySide,
  pmApp,
  tenantProjectScope,
} from '../../contracts/persistence/policies.js';
import { contract } from '../../contracts/persistence/schema.js';

interface ContractRow {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}

const writtenByEmployer = (table: ContractRow) => [
  pgPolicy('con_employer_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: activeEmployerOf(table),
  }),
  pgPolicy('con_employer_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: activeEmployerOf(table),
    withCheck: activeEmployerOf(table),
  }),
];

const placement = {
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  contractId: uuid('contract_id').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

const length = (column: AnyPgColumn) =>
  sql`length(${column}) between 1 and ${sql.raw(String(SUBCONTRACT_TEXT_MAX))}`;

export const subcontractTerm = pgTable(
  'subcontract_term',
  {
    ...placement,
    version: integer('version').notNull(),
    pricing: text('pricing').notNull(),
    scope: text('scope').notNull(),
    payWhenPaid: boolean('pay_when_paid').notNull(),
    longStopDays: integer('long_stop_days'),
    backChargeResponseDays: integer('back_charge_response_days'),
  },
  (table) => [
    unique('subcontract_term_version_uq').on(table.tenantId, table.contractId, table.version),
    check('subcontract_term_pricing_valid', inList(table.pricing, SUBCONTRACT_PRICING)),
    check('subcontract_term_scope_length', length(table.scope)),
    check(
      'subcontract_term_long_stop',
      sql`${table.payWhenPaid} = (${table.longStopDays} is not null)`,
    ),
    check(
      'subcontract_term_days_valid',
      sql`coalesce(${table.longStopDays}, 1) between 1 and 365 and coalesce(${table.backChargeResponseDays}, 1) between 1 and 365`,
    ),
    foreignKey({
      name: 'subcontract_term_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    ...writtenByEmployer(table),
  ],
).enableRLS();

const whole = (name: string) => bigint(name, { mode: 'number' });

export const backCharge = pgTable(
  'back_charge',
  {
    ...placement,
    ref: text('ref').notNull(),
    status: text('status').notNull().default('raised'),
    cause: text('cause').notNull(),
    evidence: text('evidence').notNull(),
    costedBasis: text('costed_basis').notNull(),
    amountMinor: whole('amount_minor').notNull(),
    currency: text('currency').notNull(),
    notifiedOn: date('notified_on'),
    responseDueOn: date('response_due_on'),
    answeredOn: date('answered_on'),
    answerNote: text('answer_note'),
    agreedAmountMinor: whole('agreed_amount_minor'),
    withdrawnReason: text('withdrawn_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('back_charge_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('back_charge_contract_idx').on(table.tenantId, table.projectId, table.contractId),
    check('back_charge_status_valid', inList(table.status, BACK_CHARGE_STATUSES)),
    check('back_charge_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check('back_charge_amount_positive', sql`${table.amountMinor} > 0`),
    check('back_charge_cause_length', length(table.cause)),
    check('back_charge_evidence_length', length(table.evidence)),
    check('back_charge_basis_length', length(table.costedBasis)),
    check(
      'back_charge_agreed_amount',
      sql`(${table.status} = 'agreed') = (${table.agreedAmountMinor} is not null)`,
    ),
    check(
      'back_charge_agreed_within',
      sql`coalesce(${table.agreedAmountMinor}, 1) between 1 and ${table.amountMinor}`,
    ),
    check(
      'back_charge_notice_given',
      sql`${table.status} not in ('notified', 'agreed', 'disputed') or ${table.notifiedOn} is not null`,
    ),
    check(
      'back_charge_answer_recorded',
      sql`${table.status} not in ('agreed', 'disputed') or num_nonnulls(${table.answeredOn}, ${table.answerNote}) = 2`,
    ),
    check(
      'back_charge_withdrawn_reason',
      sql`(${table.status} = 'withdrawn') = (${table.withdrawnReason} is not null)`,
    ),
    foreignKey({
      name: 'back_charge_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    ...writtenByEmployer(table),
  ],
).enableRLS();

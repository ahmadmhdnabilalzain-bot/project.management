/**
 * What the review of a bill adds (`docs/design/bill-of-quantities.md` sections 2 and 5).
 *
 * `boq_agreed_price` is the prices of a submitted revision, frozen: CON, money side, so that only
 * the employer and the contractor of the bill's contract read it, and it is never changed.
 * `boq_review_comment` is part of the bill (GRT) and holds no amount. A comment on a price is
 * `boq_review_price_comment`, CON money side like the prices.
 */
import { BOQ_COMMENT_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  callerIsActive,
  conContractParty,
  conMoneySide,
  tenantProjectScope,
} from '../../contracts/persistence/policies.js';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { grtChildPolicies } from '../../../platform/grants/grt-table.js';
import { BOQ_RECORD_TYPE, boqBill, boqItem, boqRevision } from './schema.js';

/** Only the company whose bill it is freezes its prices: reading the money is not writing it. */
const ofOwnBill = sql`exists (select 1 from boq_bill b where b.tenant_id = boq_agreed_price.tenant_id and b.id = boq_agreed_price.bill_id and b.owner_org_id = ${currentPartyOrgId})`;

/** Money reads stay open to a suspended party (`con_money_side`); writing does not. */
const writtenByActive = (name: string, table: { tenantId: AnyPgColumn }) => [
  pgPolicy(`${name}_active_insert`, {
    as: 'restrictive',
    for: 'insert',
    to: 'pm_app',
    withCheck: callerIsActive(table),
  }),
  pgPolicy(`${name}_active_update`, {
    as: 'restrictive',
    for: 'update',
    to: 'pm_app',
    using: sql`true`,
    withCheck: callerIsActive(table),
  }),
];

export const boqAgreedPrice = pgTable(
  'boq_agreed_price',
  {
    itemId: uuid('item_id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    billId: uuid('bill_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    currency: text('currency').notNull(),
    rateMinor: bigint('rate_minor', { mode: 'bigint' }),
    lumpSumMinor: bigint('lump_sum_minor', { mode: 'bigint' }),
  },
  (table) => [
    index('boq_agreed_price_revision_idx').on(table.tenantId, table.projectId, table.revisionId),
    foreignKey({
      name: 'boq_agreed_price_item_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.revisionId, table.itemId],
      foreignColumns: [
        boqItem.tenantId,
        boqItem.projectId,
        boqItem.billId,
        boqItem.revisionId,
        boqItem.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'boq_agreed_price_revision_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.revisionId],
      foreignColumns: [
        boqRevision.tenantId,
        boqRevision.projectId,
        boqRevision.billId,
        boqRevision.id,
      ],
    }).onDelete('restrict'),
    // The contract is the bill's own: a price cannot be filed under another one.
    foreignKey({
      name: 'boq_agreed_price_contract_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.contractId],
      foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id, boqBill.contractId],
    }).onDelete('restrict'),
    check(
      'boq_agreed_price_one_column',
      sql`num_nonnulls(${table.rateMinor}, ${table.lumpSumMinor}) = 1`,
    ),
    check(
      'boq_agreed_price_range',
      sql`coalesce(${table.rateMinor}, ${table.lumpSumMinor}) between 0 and 9000000000000000`,
    ),
    check('boq_agreed_price_currency', sql`${table.currency} = 'AED'`),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    ...writtenByActive('boq_agreed_price', table),
    pgPolicy('boq_agreed_price_own_bill', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: ofOwnBill,
    }),
  ],
).enableRLS();

/** The columns of a comment, with or without money beside it. */
const commentColumns = () => ({
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  billId: uuid('bill_id').notNull(),
  revisionId: uuid('revision_id').notNull(),
  /** Null for a comment on the revision as a whole. It follows the item across revisions. */
  lineageId: uuid('lineage_id'),
  body: text('body').notNull(),
  status: text('status').notNull().default('open'),
  raisedByOrgId: uuid('raised_by_org_id').notNull(),
  raisedBy: uuid('raised_by').notNull(),
  raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
  answer: text('answer'),
  answeredBy: uuid('answered_by'),
  answeredAt: timestamp('answered_at', { withTimezone: true }),
  rowVersion: integer('row_version').notNull().default(1),
});

export const boqReviewComment = pgTable('boq_review_comment', commentColumns(), (table) => [
  index('boq_review_comment_bill_idx').on(table.tenantId, table.projectId, table.billId),
  foreignKey({
    name: 'boq_review_comment_revision_fk',
    columns: [table.tenantId, table.projectId, table.billId, table.revisionId],
    foreignColumns: [
      boqRevision.tenantId,
      boqRevision.projectId,
      boqRevision.billId,
      boqRevision.id,
    ],
  }).onDelete('restrict'),
  foreignKey({
    name: 'boq_review_comment_bill_fk',
    columns: [table.tenantId, table.projectId, table.billId],
    foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id],
  }).onDelete('restrict'),
  check('boq_review_comment_status_valid', inList(table.status, BOQ_COMMENT_STATUSES)),
  check(
    'boq_review_comment_text',
    sql`length(${table.body}) between 1 and 2000 and length(${table.answer}) between 1 and 2000`,
  ),
  check(
    'boq_review_comment_answered',
    sql`${table.status} = 'open' or (${table.answer} is not null and ${table.answeredBy} is not null and ${table.answeredAt} is not null)`,
  ),
  ...grtChildPolicies({ ...table, parentId: table.billId }, BOQ_RECORD_TYPE),
]).enableRLS();

export const boqReviewPriceComment = pgTable(
  'boq_review_price_comment',
  { ...commentColumns(), contractId: uuid('contract_id').notNull() },
  (table) => [
    index('boq_review_price_comment_bill_idx').on(table.tenantId, table.projectId, table.billId),
    foreignKey({
      name: 'boq_review_price_comment_revision_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.revisionId],
      foreignColumns: [
        boqRevision.tenantId,
        boqRevision.projectId,
        boqRevision.billId,
        boqRevision.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'boq_review_price_comment_contract_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.contractId],
      foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id, boqBill.contractId],
    }).onDelete('restrict'),
    check('boq_review_price_comment_status_valid', inList(table.status, BOQ_COMMENT_STATUSES)),
    check(
      'boq_review_price_comment_text',
      sql`length(${table.body}) between 1 and 2000 and length(${table.answer}) between 1 and 2000`,
    ),
    check(
      'boq_review_price_comment_answered',
      sql`${table.status} = 'open' or (${table.answer} is not null and ${table.answeredBy} is not null and ${table.answeredAt} is not null)`,
    ),
    tenantProjectScope(table),
    conContractParty(table),
    conMoneySide(table),
    ...writtenByActive('boq_review_price_comment', table),
  ],
).enableRLS();

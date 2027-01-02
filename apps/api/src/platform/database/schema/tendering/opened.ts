import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  char,
  date,
  foreignKey,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../common.js';
import { currentTenantId } from '../current-tenant.js';
import { bids } from './bids.js';
import { tenderOpenings } from './openings.js';
import { tenderChildPolicies } from './tender-child-policies.js';

/**
 * What the opening writes (design `tender.md` 4.5 and 4.6). Only `write_opened_rows` inserts here;
 * the application holds no write grant on any of these tables.
 */

export const BOND_STATUSES = ['valid', 'expired', 'missing', 'not_required'] as const;

const pmSeal = pgRole('pm_seal').existing();
/** Milliseconds, as every time the API answers with. */
const stamped = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

interface TenderRow {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly projectId: Parameters<typeof sql>[1];
  readonly tenderId: Parameters<typeof sql>[1];
}

const sealInserts = (table: TenderRow) =>
  pgPolicy('definer_insert', {
    for: 'insert',
    to: pmSeal,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid`,
  });

/** Class TND: read by the companies on the tender. */
const readByTender = (table: TenderRow) => [...tenderChildPolicies(table), sealInserts(table)];

/** Whether the acting company holds a role on the tender that sees prices. */
export const onPriceSide = (table: TenderRow) =>
  sql`exists (select 1 from tender_party tp where tp.tender_id = ${table.tenderId} and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator')`;

/**
 * Class CON(tender): read by the companies on the tender's price side. An evaluator reads no row,
 * whatever its users' permissions say.
 */
const readByPriceSide = (table: TenderRow) => [
  ...readByTender(table),
  pgPolicy('tender_price_side', {
    as: 'restrictive',
    for: 'select',
    to: 'pm_app',
    using: onPriceSide(table),
  }),
];

export const ownColumns = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  tenderId: uuid('tender_id').notNull(),
  bidId: uuid('bid_id').notNull(),
  bidderOrgId: uuid('bidder_org_id').notNull(),
});

type OwnRow = TenderRow & {
  readonly bidId: AnyPgColumn;
  readonly bidderOrgId: AnyPgColumn;
};

interface Columns {
  readonly tenantId: AnyPgColumn;
  readonly tenderId: AnyPgColumn;
}

export const ofBid = (name: string, table: OwnRow & Columns) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.tenderId, table.bidId, table.bidderOrgId],
    foreignColumns: [bids.tenantId, bids.tenderId, bids.id, bids.bidderOrgId],
  });

export const money = (name: string) => bigint(name, { mode: 'bigint' });
export const currency = () => char('currency', { length: 3 }).notNull().default('AED');

/**
 * The technical side of an opened bid. Until the runner's release of each bid exists (design 4.5),
 * an evaluator reads none of it.
 */
export const bidTechnicalAnswers = pgTable(
  'bid_technical_answers',
  {
    ...ownColumns(),
    methodStatement: text('method_statement'),
    keyPeople: text('key_people'),
    durationDays: integer('duration_days'),
    passFail: jsonb('pass_fail').notNull(),
  },
  (table) => [
    primaryKey({ name: 'bid_technical_answers_pk', columns: [table.tenantId, table.bidId] }),
    ofBid('bid_technical_answers_bid_fk', table),
    ...readByPriceSide(table),
  ],
).enableRLS();

export const bidQualifications = pgTable(
  'bid_qualifications',
  {
    ...ownColumns(),
    position: integer('position').notNull(),
    body: text('body').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'bid_qualifications_pk',
      columns: [table.tenantId, table.bidId, table.position],
    }),
    ofBid('bid_qualifications_bid_fk', table),
    ...readByPriceSide(table),
  ],
).enableRLS();

export const bidBoqLines = pgTable(
  'bid_boq_lines',
  {
    ...ownColumns(),
    itemId: uuid('item_id').notNull(),
    unitRateMinor: money('unit_rate_minor'),
    unpricedReason: text('unpriced_reason'),
    currency: currency(),
  },
  (table) => [
    primaryKey({
      name: 'bid_boq_lines_pk',
      columns: [table.tenantId, table.bidId, table.itemId],
    }),
    ofBid('bid_boq_lines_bid_fk', table),
    check(
      'bid_boq_lines_rate_or_reason',
      sql`num_nonnulls(${table.unitRateMinor}, ${table.unpricedReason}) = 1`,
    ),
    ...readByPriceSide(table),
  ],
).enableRLS();

export const bidSecurities = pgTable(
  'bid_securities',
  {
    ...ownColumns(),
    reference: text('reference').notNull(),
    amountMinor: money('amount_minor').notNull(),
    currency: currency(),
    validUntil: date('valid_until').notNull(),
  },
  (table) => [
    primaryKey({ name: 'bid_securities_pk', columns: [table.tenantId, table.bidId] }),
    ofBid('bid_securities_bid_fk', table),
    ...readByPriceSide(table),
  ],
).enableRLS();

const recordColumns = () => ({
  ...ownColumns(),
  openingId: uuid('opening_id').notNull(),
});

const ofOpening = (name: string, table: Columns & { readonly openingId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.tenderId, table.openingId],
    foreignColumns: [tenderOpenings.tenantId, tenderOpenings.tenderId, tenderOpenings.id],
  });

/** One line of the opening record for each bid, in the order of receipt. No amounts. */
export const tenderOpeningEntries = pgTable(
  'tender_opening_entries',
  {
    ...recordColumns(),
    serialNo: integer('serial_no').notNull(),
    receivedAt: stamped('received_at').notNull(),
    // Null until the sealed files of a bid are built: nothing can assess them yet.
    documentsComplete: boolean('documents_complete'),
    bondStatus: text('bond_status', { enum: BOND_STATUSES }).notNull(),
    unpricedItemCount: integer('unpriced_item_count').notNull(),
    reservationCount: integer('reservation_count').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'tender_opening_entries_pk',
      columns: [table.tenantId, table.openingId, table.bidId],
    }),
    ofBid('tender_opening_entries_bid_fk', table),
    ofOpening('tender_opening_entries_opening_fk', table),
    check('tender_opening_entries_bond_valid', inList(table.bondStatus, BOND_STATUSES)),
    ...readByTender(table),
  ],
).enableRLS();

/** The money of the opening record: each bid's total. */
export const tenderOpeningEntriesCommercial = pgTable(
  'tender_opening_entries_commercial',
  {
    ...recordColumns(),
    totalMinor: money('total_minor').notNull(),
    currency: currency(),
  },
  (table) => [
    primaryKey({
      name: 'tender_opening_entries_commercial_pk',
      columns: [table.tenantId, table.openingId, table.bidId],
    }),
    ofBid('tender_opening_entries_commercial_bid_fk', table),
    ofOpening('tender_opening_entries_commercial_opening_fk', table),
    ...readByPriceSide(table),
  ],
).enableRLS();

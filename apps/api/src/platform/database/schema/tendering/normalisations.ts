import { sql } from 'drizzle-orm';
import { check, pgPolicy, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { currency, money, ofBid, onPriceSide, ownColumns } from './opened.js';
import { tenderChildPolicies } from './tender-child-policies.js';

export const NORMALISATION_KINDS = [
  'arithmetic_correction',
  'omission_added',
  'exclusion_priced',
  'qualification_priced',
  'provisional_sum_adjusted',
  'alternative_excluded',
  'programme_adjustment',
  'other',
] as const;

/**
 * An adjustment a person makes to an opened bid's total so that bids compare like with like
 * (design `tender.md` 4.8). Class CON(tender). Rows are only ever added: what the bidder
 * submitted never changes, and a mistake is undone by a further row.
 */
export const bidNormalisations = pgTable(
  'bid_normalisations',
  {
    id: uuid('id').notNull(),
    ...ownColumns(),
    /** The line it concerns, or null for the bid as a whole. */
    itemId: uuid('item_id'),
    kind: text('kind', { enum: NORMALISATION_KINDS }).notNull(),
    /** Added to the total; negative takes away. */
    amountMinor: money('amount_minor').notNull(),
    currency: currency(),
    note: text('note').notNull(),
    enteredByParticipantId: uuid('entered_by_participant_id').notNull(),
    enteredByUserId: uuid('entered_by_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'bid_normalisations_pk', columns: [table.tenantId, table.id] }),
    ofBid('bid_normalisations_bid_fk', table),
    check(
      'bid_normalisations_kind_valid',
      sql`${table.kind} in (${sql.raw(NORMALISATION_KINDS.map((kind) => `'${kind}'`).join(', '))})`,
    ),
    check('bid_normalisations_amount_not_zero', sql`${table.amountMinor} <> 0`),
    check('bid_normalisations_note_not_blank', sql`btrim(${table.note}) <> ''`),
    ...tenderChildPolicies(table),
    pgPolicy('tender_price_side', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: onPriceSide(table),
    }),
    // Written by the price side, and in the writer's own name.
    pgPolicy('tender_price_side_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${onPriceSide(table)} and ${table.enteredByParticipantId} = nullif(current_setting('app.participant_id', true), '')::uuid`,
    }),
  ],
).enableRLS();

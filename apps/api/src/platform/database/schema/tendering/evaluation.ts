import { sql } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { ofBid, onPriceSide, ownColumns } from './opened.js';
import { tenderChildPolicies } from './tender-child-policies.js';

/**
 * The price side's check of a bid's technical content before the evaluators see it (design
 * `tender.md` 4.5): one decision per bid, and it stands. The row carries the copy of the answers
 * the evaluators read, which a trigger takes from `bid_technical_answers`; a bid found to carry a
 * price gets no copy. The answers themselves stay with the price side (RULINGS R9: no `OR`).
 */
export const bidTechnicalReleases = pgTable(
  'bid_technical_releases',
  {
    ...ownColumns(),
    priceFound: boolean('price_found').notNull(),
    methodStatement: text('method_statement'),
    keyPeople: text('key_people'),
    durationDays: integer('duration_days'),
    passFail: jsonb('pass_fail'),
    releasedByParticipantId: uuid('released_by_participant_id').notNull(),
    releasedByUserId: uuid('released_by_user_id').notNull(),
    releasedAt: timestamp('released_at', { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'bid_technical_releases_pk', columns: [table.tenantId, table.bidId] }),
    ofBid('bid_technical_releases_bid_fk', table),
    ...tenderChildPolicies(table),
    // Decided by the price side, and in the decider's own name.
    pgPolicy('tender_price_side_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${onPriceSide(table)} and ${table.releasedByParticipantId} = nullif(current_setting('app.participant_id', true), '')::uuid`,
    }),
  ],
).enableRLS();

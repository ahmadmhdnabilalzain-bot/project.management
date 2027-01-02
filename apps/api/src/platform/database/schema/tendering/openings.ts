import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../common.js';
import { currentTenantId } from '../current-tenant.js';
import { tenderChildPolicies } from './tender-child-policies.js';
import { tenderParty, tenders } from './tenders.js';

export const OPENING_KINDS = ['single', 'technical', 'commercial'] as const;
export const OPENING_STATUSES = ['awaiting', 'opened'] as const;

const pmSeal = pgRole('pm_seal').existing();

const ofThisTender = (table: {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly tenderId: Parameters<typeof sql>[1];
}) =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid`;

const sealReads = (table: Parameters<typeof ofThisTender>[0]) =>
  pgPolicy('definer_read', { for: 'select', to: pmSeal, using: ofThisTender(table) });

/** Milliseconds, as every time the API answers with. */
const stamped = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

const ownColumns = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  tenderId: uuid('tender_id').notNull(),
});

/**
 * One opening of a closed tender's envelopes (design `tender.md` 4.6). The application starts it
 * and never marks it opened: it holds no grant on `status` or `opened_at`.
 */
export const tenderOpenings = pgTable(
  'tender_openings',
  {
    id: uuid('id').primaryKey(),
    ...ownColumns(),
    envelopeKind: text('envelope_kind', { enum: OPENING_KINDS }).notNull(),
    status: text('status', { enum: OPENING_STATUSES }).notNull().default('awaiting'),
    scheduledFor: stamped('scheduled_for'),
    openedAt: stamped('opened_at'),
    quorumRequired: integer('quorum_required').notNull().default(2),
    /** Why the opening goes ahead with fewer bids than the tender asks for. */
    reason: text('reason'),
    requestedBy: uuid('requested_by').notNull(),
    createdAt: stamped('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('tender_openings_kind_uq').on(table.tenantId, table.tenderId, table.envelopeKind),
    unique('tender_openings_tender_id_uq').on(table.tenantId, table.tenderId, table.id),
    foreignKey({
      name: 'tender_openings_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    check('tender_openings_kind_valid', inList(table.envelopeKind, OPENING_KINDS)),
    check('tender_openings_status_valid', inList(table.status, OPENING_STATUSES)),
    check('tender_openings_quorum_two', sql`${table.quorumRequired} >= 2`),
    check(
      'tender_openings_opened_at',
      sql`(${table.status} = 'opened') = (${table.openedAt} is not null)`,
    ),
    check('tender_openings_reason_length', sql`char_length(${table.reason}) between 1 and 500`),
    ...tenderChildPolicies(table),
    sealReads(table),
    pgPolicy('definer_write', {
      for: 'update',
      to: pmSeal,
      using: ofThisTender(table),
      withCheck: ofThisTender(table),
    }),
  ],
).enableRLS();

/** One person's confirmation of an opening. Append only; one user counts once. */
export const tenderOpeningConfirmations = pgTable(
  'tender_opening_confirmations',
  {
    ...ownColumns(),
    openingId: uuid('opening_id').notNull(),
    userId: uuid('user_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    tenderPartyRole: text('tender_party_role').notNull(),
    confirmedAt: stamped('confirmed_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'tender_opening_confirmations_pk',
      columns: [table.tenantId, table.openingId, table.userId],
    }),
    foreignKey({
      name: 'tender_opening_confirmations_opening_fk',
      columns: [table.tenantId, table.tenderId, table.openingId],
      foreignColumns: [tenderOpenings.tenantId, tenderOpenings.tenderId, tenderOpenings.id],
    }),
    // The company holds the role it confirms in.
    foreignKey({
      name: 'tender_opening_confirmations_party_fk',
      columns: [table.tenantId, table.tenderId, table.participantId, table.tenderPartyRole],
      foreignColumns: [
        tenderParty.tenantId,
        tenderParty.tenderId,
        tenderParty.participantId,
        tenderParty.role,
      ],
    }),
    ...tenderChildPolicies(table),
    sealReads(table),
  ],
).enableRLS();

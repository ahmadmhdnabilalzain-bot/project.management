import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../common.js';
import { currentPartyOrgId } from '../current-scope.js';
import { currentTenantId } from '../current-tenant.js';
import { organisations } from '../organisations.js';
import { bidderReadsOwnRows } from './bidder-policies.js';
import { tenderChildPolicies } from './tender-child-policies.js';
import { tenders } from './tenders.js';

export const BID_STATUSES = ['draft', 'submitted', 'withdrawn', 'opened'] as const;
export const ENVELOPE_KINDS = ['technical', 'commercial'] as const;
export const ENVELOPE_STATES = ['draft', 'submitted', 'withdrawn', 'opened'] as const;

/** `bytea` as a Node `Buffer`. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

const pmSeal = pgRole('pm_seal').existing();

/** Milliseconds, as every time the API answers with. */
const TIME_PRECISION = 3;
const stamped = (name: string) =>
  timestamp(name, { withTimezone: true, precision: TIME_PRECISION });

/**
 * What the sealing functions read and write as their owner (design `tender.md` 4.5). Tenant and
 * tender come from the transaction; no request ever switches to this role.
 */
const sealPolicy = (
  name: string,
  operation: 'select' | 'insert' | 'update',
  table: {
    readonly tenantId: Parameters<typeof sql>[1];
    readonly tenderId: Parameters<typeof sql>[1];
  },
) => {
  const own = sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid`;
  return pgPolicy(name, {
    for: operation,
    to: pmSeal,
    ...(operation === 'insert' ? {} : { using: own }),
    ...(operation === 'select' ? {} : { withCheck: own }),
  });
};

const ownColumns = () => ({
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  tenderId: uuid('tender_id').notNull(),
  bidderOrgId: uuid('bidder_org_id').notNull(),
});

/**
 * One company's bid on one tender. Written only by `seal_bid` and `withdraw_bid`: the application
 * holds no grant on it, so nobody on the host side can see that a bid exists before the opening.
 */
export const bids = pgTable(
  'bids',
  {
    ...ownColumns(),
    status: text('status', { enum: BID_STATUSES }).notNull().default('draft'),
    /**
     * The order of receipt, given at the first submission and kept through a withdrawal. The bidder
     * is granted no read of it: it would say how many companies submitted before.
     */
    serialNo: integer('serial_no'),
    /** The reference the bidder is given: random, so that it counts nothing. */
    ref: text('ref'),
    submittedAt: stamped('submitted_at'),
    withdrawnAt: stamped('withdrawn_at'),
    /** SHA-256 over the ciphertext hashes of the submitted envelopes: the bidder's receipt. */
    envelopeReceiptSha256: text('envelope_receipt_sha256'),
    createdAt: stamped('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('bids_bidder_uq').on(table.tenantId, table.tenderId, table.bidderOrgId),
    unique('bids_serial_uq').on(table.tenantId, table.tenderId, table.serialNo),
    unique('bids_ref_uq').on(table.tenantId, table.tenderId, table.ref),
    unique('bids_owner_uq').on(table.tenantId, table.tenderId, table.id, table.bidderOrgId),
    foreignKey({
      name: 'bids_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    foreignKey({
      name: 'bids_bidder_fk',
      columns: [table.tenantId, table.bidderOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check('bids_status_valid', inList(table.status, BID_STATUSES)),
    ...tenderChildPolicies(table),
    bidderReadsOwnRows(table, currentPartyOrgId),
    sealPolicy('definer_read', 'select', table),
    sealPolicy('definer_insert', 'insert', table),
    sealPolicy('definer_write', 'update', table),
  ],
).enableRLS();

/**
 * One version of one envelope of a bid, encrypted before it reaches the database. The content of a
 * row never changes; only its state does.
 */
export const bidEnvelopes = pgTable(
  'bid_envelopes',
  {
    ...ownColumns(),
    id: uuid('id').primaryKey().defaultRandom(),
    bidId: uuid('bid_id').notNull(),
    kind: text('kind', { enum: ENVELOPE_KINDS }).notNull(),
    versionNo: integer('version_no').notNull(),
    /** The issue of the package the bidder prepared against. */
    issueNo: integer('issue_no').notNull(),
    /** AES-256-GCM: nonce, then ciphertext, then tag. */
    ciphertext: bytea('ciphertext').notNull(),
    wrappedDek: bytea('wrapped_dek').notNull(),
    wrappingKeyId: text('wrapping_key_id').notNull(),
    ciphertextSha256: text('ciphertext_sha256').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    state: text('state', { enum: ENVELOPE_STATES }).notNull(),
    createdAt: stamped('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('bid_envelopes_version_uq').on(table.tenantId, table.bidId, table.kind, table.versionNo),
    // The envelope belongs to the company the bid does.
    foreignKey({
      name: 'bid_envelopes_bid_fk',
      columns: [table.tenantId, table.tenderId, table.bidId, table.bidderOrgId],
      foreignColumns: [bids.tenantId, bids.tenderId, bids.id, bids.bidderOrgId],
    }),
    foreignKey({
      name: 'bid_envelopes_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    check('bid_envelopes_kind_valid', inList(table.kind, ENVELOPE_KINDS)),
    check('bid_envelopes_state_valid', inList(table.state, ENVELOPE_STATES)),
    ...tenderChildPolicies(table),
    bidderReadsOwnRows(table, currentPartyOrgId),
    sealPolicy('definer_read', 'select', table),
    sealPolicy('definer_insert', 'insert', table),
    sealPolicy('definer_write', 'update', table),
  ],
).enableRLS();

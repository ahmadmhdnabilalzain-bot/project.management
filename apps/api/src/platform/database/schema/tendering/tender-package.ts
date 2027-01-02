import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  numeric,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { drawingRevisions } from '../../../../modules/document-control/register/drawings.schema.js';
import { inList, tenantIdColumn } from '../common.js';
import { organisations } from '../organisations.js';
import { currentPartyOrgId } from '../current-scope.js';
import { currentTenantId } from '../current-tenant.js';
import { users } from '../users.js';
import { bidderReadsOwnInvitation, bidderReadsPart } from './bidder-policies.js';
import { tenderChildPolicies } from './tender-child-policies.js';
import { tenders } from './tenders.js';

export const CRITERION_KINDS = ['technical', 'commercial'] as const;
export const INVITATION_STATUSES = [
  'invited',
  'acknowledged',
  'declined',
  'lapsed',
  'withdrawn_by_runner',
] as const;

const pmTenderParty = pgRole('pm_tender_party').existing();
const pmSeal = pgRole('pm_seal').existing();

/** What the sealing functions read: one tender's rows, as the transaction names it. */
const sealReads = (table: {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly tenderId: Parameters<typeof sql>[1];
}) =>
  pgPolicy('seal_read', {
    for: 'select',
    to: pmSeal,
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid`,
  });

const ownColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  tenderId: uuid('tender_id').notNull(),
  /** The order the runner wrote the rows in. */
  position: integer('position').notNull(),
});

/** What bids are scored on (design 4.4). Fixed at issue (Federal Art. 22: announced criteria only). */
export const tenderCriteria = pgTable(
  'tender_criteria',
  {
    ...ownColumns(),
    kind: text('kind', { enum: CRITERION_KINDS }).notNull(),
    labelEn: text('label_en'),
    labelAr: text('label_ar'),
    maxScore: integer('max_score').notNull(),
    weightPct: integer('weight_pct').notNull(),
    isPassFail: boolean('is_pass_fail').notNull().default(false),
  },
  (table) => [
    unique('tender_criteria_position_uq').on(table.tenantId, table.tenderId, table.position),
    foreignKey({
      name: 'tender_criteria_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    check('tender_criteria_kind_valid', inList(table.kind, CRITERION_KINDS)),
    check(
      'tender_criteria_label_present',
      sql`num_nonnulls(${table.labelEn}, ${table.labelAr}) > 0`,
    ),
    check('tender_criteria_label_en_length', sql`char_length(${table.labelEn}) between 1 and 200`),
    check('tender_criteria_label_ar_length', sql`char_length(${table.labelAr}) between 1 and 200`),
    check('tender_criteria_max_score_range', sql`${table.maxScore} between 1 and 1000`),
    check('tender_criteria_weight_range', sql`${table.weightPct} between 0 and 100`),
    // Only a scored criterion weighs: the scored ones alone add up to 100 at the issue.
    check(
      'tender_criteria_pass_fail_weight',
      sql`not ${table.isPassFail} or ${table.weightPct} = 0`,
    ),
    ...tenderChildPolicies(table),
    bidderReadsPart(table),
  ],
).enableRLS();

/**
 * The bill of quantities, as issued to every bidder. **Quantities only, no rate**: what a bidder
 * charges is its own sealed record.
 */
export const tenderBoqItems = pgTable(
  'tender_boq_items',
  {
    ...ownColumns(),
    /** 0 is the first issue; an addendum writes the next. */
    issueNo: integer('issue_no').notNull().default(0),
    itemNo: text('item_no').notNull(),
    section: text('section'),
    descriptionEn: text('description_en'),
    descriptionAr: text('description_ar'),
    uom: text('uom').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    isProvisional: boolean('is_provisional').notNull().default(false),
    isAlternative: boolean('is_alternative').notNull().default(false),
  },
  (table) => [
    unique('tender_boq_items_item_uq').on(
      table.tenantId,
      table.tenderId,
      table.issueNo,
      table.itemNo,
    ),
    // Also the order a page of the bill is read in.
    unique('tender_boq_items_position_uq').on(
      table.tenantId,
      table.tenderId,
      table.issueNo,
      table.position,
    ),
    foreignKey({
      name: 'tender_boq_items_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    check('tender_boq_items_issue_no_valid', sql`${table.issueNo} >= 0`),
    check(
      'tender_boq_items_description_present',
      sql`num_nonnulls(${table.descriptionEn}, ${table.descriptionAr}) > 0`,
    ),
    check('tender_boq_items_item_no_length', sql`char_length(${table.itemNo}) between 1 and 30`),
    check('tender_boq_items_section_length', sql`char_length(${table.section}) between 1 and 120`),
    check(
      'tender_boq_items_description_en_length',
      sql`char_length(${table.descriptionEn}) between 1 and 1000`,
    ),
    check(
      'tender_boq_items_description_ar_length',
      sql`char_length(${table.descriptionAr}) between 1 and 1000`,
    ),
    check('tender_boq_items_uom_length', sql`char_length(${table.uom}) between 1 and 20`),
    check('tender_boq_items_quantity_positive', sql`${table.quantity} > 0`),
    ...tenderChildPolicies(table),
    bidderReadsPart(table),
  ],
).enableRLS();

/**
 * Which companies a tender is sent to (design 4.4). Only members of the tender read it: a bidder
 * must never learn who else was invited.
 */
export const tenderInvitations = pgTable(
  'tender_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    tenderId: uuid('tender_id').notNull(),
    bidderOrgId: uuid('bidder_org_id').notNull(),
    status: text('status', { enum: INVITATION_STATUSES }).notNull().default('invited'),
    invitedBy: uuid('invited_by').notNull(),
    invitedAt: timestamp('invited_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    // When the company acknowledged or declined.
    respondedAt: timestamp('responded_at', { withTimezone: true, precision: 3 }),
  },
  (table) => [
    // One organisation bids once per tender; a joint venture is one organisation.
    unique('tender_invitations_bidder_uq').on(table.tenantId, table.tenderId, table.bidderOrgId),
    foreignKey({
      name: 'tender_invitations_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    foreignKey({
      name: 'tender_invitations_bidder_fk',
      columns: [table.tenantId, table.bidderOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'tender_invitations_invited_by_fk',
      columns: [table.tenantId, table.invitedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('tender_invitations_status_valid', inList(table.status, INVITATION_STATUSES)),
    ...tenderChildPolicies(table),
    bidderReadsOwnInvitation(table),
    // `answer_invitation` records the company's acknowledgement or refusal.
    pgPolicy('definer_write', {
      for: 'update',
      to: pmTenderParty,
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('definer_read', {
      for: 'select',
      to: pmTenderParty,
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('seal_read', {
      for: 'select',
      to: pmSeal,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid and ${table.bidderOrgId} = ${currentPartyOrgId}`,
    }),
    // `close_due_tender()` lapses what was not answered by the deadline, and nothing else.
    pgPolicy('seal_lapse_read', {
      for: 'select',
      to: pmSeal,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid and ${table.status} in ('invited', 'lapsed')`,
    }),
    pgPolicy('seal_lapse', {
      for: 'update',
      to: pmSeal,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.tenderId} = nullif(current_setting('app.tender_id', true), '')::uuid and ${table.status} = 'invited'`,
      withCheck: sql`${table.status} = 'lapsed'`,
    }),
  ],
).enableRLS();

/** The drawings picked for a draft. Issuing copies them into the frozen issue. */
export const tenderDraftItems = pgTable(
  'tender_draft_items',
  {
    ...ownColumns(),
    drawingRevisionId: uuid('drawing_revision_id').notNull(),
  },
  (table) => [
    unique('tender_draft_items_revision_uq').on(
      table.tenantId,
      table.tenderId,
      table.drawingRevisionId,
    ),
    unique('tender_draft_items_position_uq').on(table.tenantId, table.tenderId, table.position),
    foreignKey({
      name: 'tender_draft_items_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    foreignKey({
      name: 'tender_draft_items_revision_fk',
      columns: [table.tenantId, table.projectId, table.drawingRevisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }),
    ...tenderChildPolicies(table),
  ],
).enableRLS();

/** One issue of the package: 0 for the first, then one per addendum. Never changed. */
export const tenderIssues = pgTable(
  'tender_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    tenderId: uuid('tender_id').notNull(),
    issueNo: integer('issue_no').notNull(),
    /** The frozen sets of document control that hold these revisions. */
    baselineSetIds: uuid('baseline_set_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    issuedBy: uuid('issued_by').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    unique('tender_issues_no_uq').on(table.tenantId, table.tenderId, table.issueNo),
    unique('tender_issues_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: 'tender_issues_tender_fk',
      columns: [table.tenantId, table.projectId, table.tenderId],
      foreignColumns: [tenders.tenantId, tenders.projectId, tenders.id],
    }),
    foreignKey({
      name: 'tender_issues_issued_by_fk',
      columns: [table.tenantId, table.issuedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('tender_issues_issue_no_valid', sql`${table.issueNo} >= 0`),
    ...tenderChildPolicies(table),
    bidderReadsPart(table),
    sealReads(table),
  ],
).enableRLS();

export const tenderIssueItems = pgTable(
  'tender_issue_items',
  {
    ...ownColumns(),
    issueId: uuid('issue_id').notNull(),
    drawingRevisionId: uuid('drawing_revision_id').notNull(),
    /** The file as issued. Null while the revision holds no file. */
    fileSha256: text('file_sha256'),
  },
  (table) => [
    unique('tender_issue_items_revision_uq').on(
      table.tenantId,
      table.issueId,
      table.drawingRevisionId,
    ),
    foreignKey({
      name: 'tender_issue_items_issue_fk',
      columns: [table.tenantId, table.projectId, table.issueId],
      foreignColumns: [tenderIssues.tenantId, tenderIssues.projectId, tenderIssues.id],
    }),
    foreignKey({
      name: 'tender_issue_items_revision_fk',
      columns: [table.tenantId, table.projectId, table.drawingRevisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }),
    ...tenderChildPolicies(table),
  ],
).enableRLS();

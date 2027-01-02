/**
 * The handover package (`docs/design/handover-and-taking-over.md` section 2). Every table is WSH:
 * the item, its status and what blocks handover are read by every company on the project. No table
 * has a money column or a `has_cost` flag (L-049).
 *
 * The design's `grt_` siblings are for files a subcontractor submits itself. Subcontractors have no
 * login (L-061): the main contractor provides their items and names them on the record.
 */
import {
  CLOSEOUT_CATEGORIES,
  CLOSEOUT_ROUND_OUTCOMES,
  CLOSEOUT_DUE_REQUEST_OUTCOMES,
  CLOSEOUT_WAIVER_OUTCOMES,
  CLOSEOUT_STATUSES,
  HANDOVER_ATTESTATION_KINDS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';

export const CLOSEOUT_ITEM_RECORD_TYPE = 'closeout_item';
/** A record of its own: the engine keeps one chain of one template per record. */
export const CLOSEOUT_WAIVER_RECORD_TYPE = 'closeout_waiver';

export const CLOSEOUT_DUE_REQUEST_RECORD_TYPE = 'closeout_due_request';

const wshPolicies = (table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return [
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    // Only an active party writes, as on every record a suspended company may still read.
    ...grtWritePolicies(),
  ];
};

const scopeColumns = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
});

const projectKey = (
  table: { readonly tenantId: AnyPgColumn; readonly projectId: AnyPgColumn },
  name: string,
) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }).onDelete('restrict');

const companyKey = (tenantId: AnyPgColumn, orgId: AnyPgColumn, name: string) =>
  foreignKey({
    name,
    columns: [tenantId, orgId],
    foreignColumns: [organisations.tenantId, organisations.id],
  }).onDelete('restrict');

/** One row for each project that changed a default. A project without one runs on the defaults. */
export const handoverSettings = pgTable(
  'handover_settings',
  {
    ...scopeColumns(),
    weightAuthorityBps: integer('weight_authority_bps').notNull(),
    weightPackageBps: integer('weight_package_bps').notNull(),
    weightQualityBps: integer('weight_quality_bps').notNull(),
    reviewSlaDays: integer('review_sla_days').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'handover_settings_pk', columns: [table.tenantId, table.projectId] }),
    projectKey(table, 'handover_settings_project_fk'),
    check(
      'handover_settings_weights_add_up',
      sql`${table.weightAuthorityBps} >= 0 and ${table.weightPackageBps} >= 0 and ${table.weightQualityBps} >= 0 and ${table.weightAuthorityBps} + ${table.weightPackageBps} + ${table.weightQualityBps} = 10000`,
    ),
    check('handover_settings_sla_range', sql`${table.reviewSlaDays} between 1 and 60`),
    ...wshPolicies(table),
  ],
).enableRLS();

/** What the employer takes on itself where the platform cannot decide (design section 2.8). */
export const handoverAttestation = pgTable(
  'handover_attestation',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    kind: text('kind').notNull(),
    reason: text('reason').notNull(),
    attestedBy: uuid('attested_by').notNull(),
    attestedOrgId: uuid('attested_org_id').notNull(),
    attestedAt: timestamp('attested_at', { withTimezone: true }).notNull(),
    revokedBy: uuid('revoked_by'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    projectKey(table, 'handover_attestation_project_fk'),
    companyKey(table.tenantId, table.attestedOrgId, 'handover_attestation_company_fk'),
    uniqueIndex('handover_attestation_one_standing_uq')
      .on(table.tenantId, table.projectId, table.kind)
      .where(sql`${table.revokedAt} is null`),
    index('handover_attestation_project_idx').on(table.tenantId, table.projectId),
    check('handover_attestation_kind_valid', inList(table.kind, HANDOVER_ATTESTATION_KINDS)),
    check('handover_attestation_reason_present', sql`btrim(${table.reason}) <> ''`),
    check(
      'handover_attestation_revoked_whole',
      sql`(${table.revokedAt} is null) = (${table.revokedBy} is null)`,
    ),
    ...wshPolicies(table),
  ],
).enableRLS();

export const closeoutItem = pgTable(
  'closeout_item',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    ref: text('ref').notNull(),
    category: text('category', { enum: CLOSEOUT_CATEGORIES }).notNull(),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    /** Set on a standard item, so that filling the list twice adds nothing twice. */
    standardKey: text('standard_key'),
    systemLabel: text('system_label'),
    disciplineCode: text('discipline_code'),
    /** The company that provides the item and submits it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The record-only subcontractor or supplier it is for. */
    namedOrgId: uuid('named_org_id'),
    reviewerOrgId: uuid('reviewer_org_id'),
    required: boolean('required').notNull().default(true),
    status: text('status', { enum: CLOSEOUT_STATUSES }).notNull().default('draft'),
    notApplicableReason: text('not_applicable_reason'),
    dueOn: date('due_on'),
    currentRoundNo: integer('current_round_no').notNull().default(0),
    acceptedRoundNo: integer('accepted_round_no'),
    /** The approved waiver of a waived item. */
    waiverId: uuid('waiver_id'),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('closeout_item_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('closeout_item_ref_uq').on(table.tenantId, table.projectId, table.ref),
    uniqueIndex('closeout_item_standard_uq')
      .on(table.tenantId, table.projectId, table.standardKey)
      .where(sql`${table.standardKey} is not null`),
    index('closeout_item_status_idx').on(table.tenantId, table.projectId, table.status),
    index('closeout_item_owner_idx').on(table.tenantId, table.projectId, table.ownerOrgId),
    projectKey(table, 'closeout_item_project_fk'),
    companyKey(table.tenantId, table.ownerOrgId, 'closeout_item_owner_fk'),
    companyKey(table.tenantId, table.namedOrgId, 'closeout_item_named_fk'),
    companyKey(table.tenantId, table.reviewerOrgId, 'closeout_item_reviewer_fk'),
    check('closeout_item_category_valid', inList(table.category, CLOSEOUT_CATEGORIES)),
    check('closeout_item_discipline_code_valid', sql`${table.disciplineCode} ~ '^[A-Z0-9]{1,10}$'`),
    check('closeout_item_status_valid', inList(table.status, CLOSEOUT_STATUSES)),
    check(
      'closeout_item_title_present',
      sql`coalesce(btrim(${table.titleEn}), btrim(${table.titleAr}), '') <> ''`,
    ),
    check(
      'closeout_item_not_applicable_reason',
      sql`(${table.status} = 'not_applicable') = (${table.notApplicableReason} is not null)`,
    ),
    check(
      'closeout_item_accepted_round',
      sql`${table.status} <> 'accepted' or ${table.acceptedRoundNo} >= 1`,
    ),
    check(
      'closeout_item_waived_by_waiver',
      sql`${table.status} <> 'waived' or ${table.waiverId} is not null`,
    ),
    ...wshPolicies(table),
  ],
).enableRLS();

/**
 * The review of a round that never had one: submitted before items were reviewed, and withdrawn by
 * the upgrade that added the review (`M15-2a`). No approval instance carries this id.
 */
export const NO_REVIEW_INSTANCE = '00000000-0000-0000-0000-000000000000';

/** One submission. Only its outcome is ever written again (migration trigger). */
export const closeoutItemRound = pgTable(
  'closeout_item_round',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    itemId: uuid('item_id').notNull(),
    roundNo: integer('round_no').notNull(),
    submittedBy: uuid('submitted_by').notNull(),
    submittedOrgId: uuid('submitted_org_id').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull(),
    priceFreeDeclared: boolean('price_free_declared').notNull(),
    note: text('note'),
    /** SHA-256 over the round's files, so that a changed list is visible. */
    manifestSha256: text('manifest_sha256').notNull(),
    /** The approval instance and cycle that review this round; its decision holds the comment. */
    reviewInstanceId: uuid('review_instance_id').notNull(),
    reviewCycle: integer('review_cycle').notNull(),
    outcome: text('outcome', { enum: CLOSEOUT_ROUND_OUTCOMES }).notNull().default('pending'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [
    unique('closeout_item_round_no_uq').on(table.tenantId, table.itemId, table.roundNo),
    unique('closeout_item_round_scope_uq').on(table.tenantId, table.projectId, table.id),
    index('closeout_item_round_item_idx').on(table.tenantId, table.projectId, table.itemId),
    foreignKey({
      name: 'closeout_item_round_item_fk',
      columns: [table.tenantId, table.projectId, table.itemId],
      foreignColumns: [closeoutItem.tenantId, closeoutItem.projectId, closeoutItem.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.submittedOrgId, 'closeout_item_round_company_fk'),
    check('closeout_item_round_price_free', sql`${table.priceFreeDeclared}`),
    check('closeout_item_round_outcome_valid', inList(table.outcome, CLOSEOUT_ROUND_OUTCOMES)),
    check('closeout_item_round_manifest_format', sql`${table.manifestSha256} ~ '^[0-9a-f]{64}$'`),
    ...wshPolicies(table),
  ],
).enableRLS();

/**
 * Every move of an item's due date, insert-only. The audit log keeps only digests, so the history
 * a person reads is kept here.
 */
export const closeoutItemDueChange = pgTable(
  'closeout_item_due_change',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    itemId: uuid('item_id').notNull(),
    fromOn: date('from_on'),
    toOn: date('to_on'),
    changedBy: uuid('changed_by').notNull(),
    changedOrgId: uuid('changed_org_id').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('closeout_item_due_change_item_idx').on(table.tenantId, table.projectId, table.itemId),
    foreignKey({
      name: 'closeout_item_due_change_item_fk',
      columns: [table.tenantId, table.projectId, table.itemId],
      foreignColumns: [closeoutItem.tenantId, closeoutItem.projectId, closeoutItem.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.changedOrgId, 'closeout_item_due_change_company_fk'),
    ...wshPolicies(table),
  ],
).enableRLS();

/** The files of a round: an uploaded file, or a published as-built revision that is only linked. */
export const closeoutItemRoundFile = pgTable(
  'closeout_item_round_file',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    roundId: uuid('round_id').notNull(),
    attachmentId: uuid('attachment_id'),
    drawingRevisionId: uuid('drawing_revision_id'),
    /** The file's name, or the drawing's number and revision, as it was at submission. */
    name: text('name').notNull(),
  },
  (table) => [
    index('closeout_item_round_file_round_idx').on(table.tenantId, table.projectId, table.roundId),
    foreignKey({
      name: 'closeout_item_round_file_round_fk',
      columns: [table.tenantId, table.projectId, table.roundId],
      foreignColumns: [
        closeoutItemRound.tenantId,
        closeoutItemRound.projectId,
        closeoutItemRound.id,
      ],
    }).onDelete('restrict'),
    check(
      'closeout_item_round_file_one_source',
      sql`(${table.attachmentId} is null) <> (${table.drawingRevisionId} is null)`,
    ),
    ...wshPolicies(table),
  ],
).enableRLS();

/** A request to waive an item. Only its outcome is ever written again (migration trigger). */
export const closeoutWaiver = pgTable(
  'closeout_waiver',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    itemId: uuid('item_id').notNull(),
    reason: text('reason').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    requestedOrgId: uuid('requested_org_id').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    outcome: text('outcome', { enum: CLOSEOUT_WAIVER_OUTCOMES }).notNull().default('pending'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Set in the same transaction as the request, once its approval has started. */
    reviewInstanceId: uuid('review_instance_id'),
  },
  (table) => [
    uniqueIndex('closeout_waiver_one_pending_uq')
      .on(table.tenantId, table.itemId)
      .where(sql`${table.outcome} = 'pending'`),
    index('closeout_waiver_item_idx').on(table.tenantId, table.projectId, table.itemId),
    foreignKey({
      name: 'closeout_waiver_item_fk',
      columns: [table.tenantId, table.projectId, table.itemId],
      foreignColumns: [closeoutItem.tenantId, closeoutItem.projectId, closeoutItem.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.requestedOrgId, 'closeout_waiver_company_fk'),
    check('closeout_waiver_outcome_valid', inList(table.outcome, CLOSEOUT_WAIVER_OUTCOMES)),
    check('closeout_waiver_reason_present', sql`btrim(${table.reason}) <> ''`),
    ...wshPolicies(table),
  ],
).enableRLS();

/** A provider's request for a new due date. Only its outcome is written again (trigger). */
export const closeoutDueRequest = pgTable(
  'closeout_due_request',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    itemId: uuid('item_id').notNull(),
    dueOn: date('due_on').notNull(),
    reason: text('reason').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    requestedOrgId: uuid('requested_org_id').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    outcome: text('outcome', { enum: CLOSEOUT_DUE_REQUEST_OUTCOMES }).notNull().default('pending'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Set in the same transaction as the request, once its approval has started. */
    reviewInstanceId: uuid('review_instance_id'),
  },
  (table) => [
    uniqueIndex('closeout_due_request_one_pending_uq')
      .on(table.tenantId, table.itemId)
      .where(sql`${table.outcome} = 'pending'`),
    index('closeout_due_request_item_idx').on(table.tenantId, table.projectId, table.itemId),
    foreignKey({
      name: 'closeout_due_request_item_fk',
      columns: [table.tenantId, table.projectId, table.itemId],
      foreignColumns: [closeoutItem.tenantId, closeoutItem.projectId, closeoutItem.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.requestedOrgId, 'closeout_due_request_company_fk'),
    check(
      'closeout_due_request_outcome_valid',
      inList(table.outcome, CLOSEOUT_DUE_REQUEST_OUTCOMES),
    ),
    check('closeout_due_request_reason_present', sql`btrim(${table.reason}) <> ''`),
    ...wshPolicies(table),
  ],
).enableRLS();

/** Every reopening of an accepted item, insert-only. */
export const closeoutItemReopening = pgTable(
  'closeout_item_reopening',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    itemId: uuid('item_id').notNull(),
    roundNo: integer('round_no').notNull(),
    reason: text('reason').notNull(),
    reopenedBy: uuid('reopened_by').notNull(),
    reopenedOrgId: uuid('reopened_org_id').notNull(),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('closeout_item_reopening_item_idx').on(table.tenantId, table.projectId, table.itemId),
    foreignKey({
      name: 'closeout_item_reopening_item_fk',
      columns: [table.tenantId, table.projectId, table.itemId],
      foreignColumns: [closeoutItem.tenantId, closeoutItem.projectId, closeoutItem.id],
    }).onDelete('restrict'),
    companyKey(table.tenantId, table.reopenedOrgId, 'closeout_item_reopening_company_fk'),
    check('closeout_item_reopening_reason_present', sql`btrim(${table.reason}) <> ''`),
    ...wshPolicies(table),
  ],
).enableRLS();

/**
 * One issue of the package by transmittal (design 2.7). Insert-only (migration trigger): a later
 * issue supersedes it. Who it went to is on the transmittal, which only those companies read.
 */
export const handoverPackageIssue = pgTable(
  'handover_package_issues',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    ref: text('ref').notNull(),
    seq: integer('seq').notNull(),
    /** An id of another module's record; no foreign key (ADR-0014 D1). */
    transmittalId: uuid('transmittal_id').notNull(),
    itemCount: integer('item_count').notNull(),
    manifestSha256: text('manifest_sha256').notNull(),
    supersedesIssueId: uuid('supersedes_issue_id'),
    issuedBy: uuid('issued_by').notNull(),
    issuedOrgId: uuid('issued_org_id').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    unique('handover_package_issue_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('handover_package_issue_seq_uq').on(table.tenantId, table.projectId, table.seq),
    unique('handover_package_issue_ref_uq').on(table.tenantId, table.projectId, table.ref),
    unique('handover_package_issue_company_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.issuedOrgId,
    ),
    projectKey(table, 'handover_package_issue_project_fk'),
    companyKey(table.tenantId, table.issuedOrgId, 'handover_package_issue_company_fk'),
    foreignKey({
      name: 'handover_package_issue_supersedes_fk',
      columns: [table.tenantId, table.projectId, table.supersedesIssueId, table.issuedOrgId],
      foreignColumns: [table.tenantId, table.projectId, table.id, table.issuedOrgId],
    }).onDelete('restrict'),
    check('handover_package_issue_item_count', sql`${table.itemCount} >= 1`),
    check('handover_package_issue_manifest', sql`${table.manifestSha256} ~ '^[0-9a-f]{64}$'`),
    ...wshPolicies(table),
  ],
).enableRLS();

/** Each file of an issue: the item, the round that was accepted and the version that went out. */
export const handoverPackageIssueItem = pgTable(
  'handover_package_issue_items',
  {
    id: uuid('id').primaryKey(),
    ...scopeColumns(),
    issueId: uuid('issue_id').notNull(),
    itemId: uuid('item_id').notNull(),
    roundNo: integer('round_no').notNull(),
    documentVersionId: uuid('document_version_id').notNull(),
    fileSha256: text('file_sha256').notNull(),
  },
  (table) => [
    index('handover_package_issue_item_issue_idx').on(
      table.tenantId,
      table.projectId,
      table.issueId,
    ),
    foreignKey({
      name: 'handover_package_issue_item_issue_fk',
      columns: [table.tenantId, table.projectId, table.issueId],
      foreignColumns: [
        handoverPackageIssue.tenantId,
        handoverPackageIssue.projectId,
        handoverPackageIssue.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'handover_package_issue_item_item_fk',
      columns: [table.tenantId, table.projectId, table.itemId],
      foreignColumns: [closeoutItem.tenantId, closeoutItem.projectId, closeoutItem.id],
    }).onDelete('restrict'),
    check('handover_package_issue_item_sha256', sql`${table.fileSha256} ~ '^[0-9a-f]{64}$'`),
    ...wshPolicies(table),
  ],
).enableRLS();

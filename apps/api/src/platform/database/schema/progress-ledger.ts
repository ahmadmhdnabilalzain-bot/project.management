import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  pgPolicy,
} from 'drizzle-orm/pg-core';
import { inList, tenantPolicy } from './common.js';
import {
  BP_FULL,
  PPM_FULL,
  inScope,
  projectScopePolicy,
  provisioningDefiner,
} from './progress-scope.js';
import { wbsNodes } from './project-structure.js';

/**
 * Progress claims, decisions and the derived current value (design §8.2), class WSH except the
 * tenant-wide marker `progress_node_used`. Progress is site status: **no column holds money**.
 * Values are integer ppm (1,000,000 = 100%). Triggers, column grants and the append-only rule are
 * in migration M04-2a, not here.
 */

export const VERIFICATION_STATUSES = ['accepted', 'adjusted', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/** A claim for one leaf: cumulative value as of a date. Append-only. */
export const progressEntry = pgTable(
  'progress_entry',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    /** Order of recording; the tie-break between entries of one `as_of_date`. */
    entrySeq: bigint('entry_seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
    asOfDate: date('as_of_date').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    claimedBy: uuid('claimed_by').notNull(),
    claimedByOrgId: uuid('claimed_by_org_id').notNull(),
    claimedPpm: integer('claimed_ppm').notNull(),
    quantityMilli: bigint('quantity_milli', { mode: 'number' }),
    stepsDone: integer('steps_done').array(),
    manualBp: integer('manual_bp'),
    sourceDsrLineId: uuid('source_dsr_line_id'),
    isCorrection: boolean('is_correction').notNull().default(false),
    correctionReason: text('correction_reason'),
  },
  (table) => [
    unique('progress_entry_scope_uq').on(
      table.tenantId,
      table.projectId,
      table.wbsNodeId,
      table.id,
    ),
    foreignKey({
      name: 'progress_entry_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    index('progress_entry_effective_idx').on(
      table.tenantId,
      table.projectId,
      table.wbsNodeId,
      table.asOfDate.desc(),
      table.entrySeq.desc(),
    ),
    index('progress_entry_seq_idx').on(table.tenantId, table.projectId, table.entrySeq),
    check('progress_entry_as_of', sql`${table.asOfDate} >= '2000-01-01'`),
    check(
      'progress_entry_ppm',
      sql`${table.claimedPpm} between 0 and ${sql.raw(String(PPM_FULL))}`,
    ),
    check('progress_entry_quantity', sql`${table.quantityMilli} >= 0`),
    check(
      'progress_entry_manual',
      sql`${table.manualBp} between 0 and ${sql.raw(String(BP_FULL))}`,
    ),
    check(
      'progress_entry_correction',
      sql`${table.isCorrection} = false or length(btrim(${table.correctionReason})) > 0`,
    ),
    check('progress_entry_reason_length', sql`char_length(${table.correctionReason}) <= 500`),
    projectScopePolicy(table),
    // Read by the work-package function of the installation commands (RULINGS §3).
    pgPolicy('installation_definer_read', {
      as: 'permissive',
      for: 'select',
      to: provisioningDefiner,
      using: inScope(table),
    }),
  ],
).enableRLS();

/** The consultant's decision on one entry. Append-only; the maker never verifies (trigger). */
export const progressVerification = pgTable(
  'progress_verification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    entryId: uuid('entry_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    /** The report under which the decision was taken; null outside a report review. */
    reportId: uuid('report_id'),
    status: text('status').notNull(),
    verifiedPpm: integer('verified_ppm'),
    verifiedQuantityMilli: bigint('verified_quantity_milli', { mode: 'number' }),
    comment: text('comment'),
    verifiedBy: uuid('verified_by').notNull(),
    verifiedByOrgId: uuid('verified_by_org_id').notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    unique('progress_verification_scope_uq').on(
      table.tenantId,
      table.projectId,
      table.wbsNodeId,
      table.id,
    ),
    foreignKey({
      name: 'progress_verification_entry_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId, table.entryId],
      foreignColumns: [
        progressEntry.tenantId,
        progressEntry.projectId,
        progressEntry.wbsNodeId,
        progressEntry.id,
      ],
    }).onDelete('restrict'),
    index('progress_verification_node_idx').on(
      table.tenantId,
      table.projectId,
      table.wbsNodeId,
      table.verifiedAt.desc(),
    ),
    check('progress_verification_status', inList(table.status, VERIFICATION_STATUSES)),
    check(
      'progress_verification_value',
      sql`(${table.status} = 'rejected') = (${table.verifiedPpm} is null)`,
    ),
    check(
      'progress_verification_ppm',
      sql`${table.verifiedPpm} between 0 and ${sql.raw(String(PPM_FULL))}`,
    ),
    check('progress_verification_quantity', sql`${table.verifiedQuantityMilli} >= 0`),
    check(
      'progress_verification_comment',
      sql`${table.status} = 'accepted' or coalesce(length(btrim(${table.comment})), 0) > 0`,
    ),
    check('progress_verification_comment_length', sql`char_length(${table.comment}) <= 500`),
    projectScopePolicy(table),
  ],
).enableRLS();

/**
 * The latest claimed and certified value of a leaf, written in the transaction of the entry or
 * verification that moved it. Derived: rebuildable from the two append-only tables.
 */
export const progressLeafCurrent = pgTable(
  'progress_leaf_current',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    claimedEntryId: uuid('claimed_entry_id').notNull(),
    claimedPpm: integer('claimed_ppm').notNull(),
    claimedAsOf: date('claimed_as_of').notNull(),
    certifiedVerificationId: uuid('certified_verification_id'),
    certifiedPpm: integer('certified_ppm'),
    /** The `as_of_date` and `entry_seq` of the certified entry, so an older entry never overtakes a newer one. */
    certifiedAsOf: date('certified_as_of'),
    certifiedEntrySeq: bigint('certified_entry_seq', { mode: 'number' }),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    primaryKey({ name: 'progress_leaf_current_pk', columns: [table.tenantId, table.wbsNodeId] }),
    foreignKey({
      name: 'progress_leaf_current_entry_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId, table.claimedEntryId],
      foreignColumns: [
        progressEntry.tenantId,
        progressEntry.projectId,
        progressEntry.wbsNodeId,
        progressEntry.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'progress_leaf_current_verification_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId, table.certifiedVerificationId],
      foreignColumns: [
        progressVerification.tenantId,
        progressVerification.projectId,
        progressVerification.wbsNodeId,
        progressVerification.id,
      ],
    }).onDelete('restrict'),
    index('progress_leaf_current_project_idx').on(table.tenantId, table.projectId),
    check(
      'progress_leaf_current_certified',
      sql`num_nulls(${table.certifiedVerificationId}, ${table.certifiedPpm}, ${table.certifiedAsOf}, ${table.certifiedEntrySeq}) in (0, 4)`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();

/**
 * One row per WBS node that has ever had an entry, so the trigger that refuses a child under such
 * a node can read it from a project-less tenant transaction (the structure service's). Ids only.
 */
export const progressNodeUsed = pgTable(
  'progress_node_used',
  {
    tenantId: uuid('tenant_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
  },
  (table) => [
    primaryKey({ name: 'progress_node_used_pk', columns: [table.tenantId, table.wbsNodeId] }),
    tenantPolicy(table),
  ],
).enableRLS();

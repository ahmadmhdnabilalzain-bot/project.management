/**
 * The runs and hints of the AI hints (design ai-review-hints 4.2). Both are GRT records with one
 * grant, the originator's: no other company is ever given one.
 */
import {
  HINT_AUDIENCES,
  HINT_CATEGORIES,
  HINT_CHECK_STATE_REASONS,
  HINT_CHECK_STATES,
  HINT_CONFIDENCES,
  HINT_RUN_MODES,
  HINT_RUN_STATUSES,
  HINT_REASON_CODES,
  HINT_STATUSES,
  HINT_VERDICTS,
  HINT_UNAVAILABLE_REASONS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { projects } from '../../platform/database/schema/projects.js';
import { inList, tenantIdColumn, tenantPolicy } from '../../platform/database/schema/common.js';
import { grtChildPolicies, grtPolicies } from '../../platform/grants/grt-table.js';

export const HINT_RUN_RECORD_TYPE = 'ai_hint_run';
export const HINT_RECORD_TYPE = 'ai_hint';
/** `dismissed` is written by dismissing a hint; the others are what a person sends. */
export const HINT_FEEDBACK_VERDICTS = [...HINT_VERDICTS, 'dismissed'] as const;

const scopeColumns = () => ({
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
});

export const aiHintRuns = pgTable(
  'ai_hint_runs',
  {
    ...scopeColumns(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    submittalRevisionId: uuid('submittal_revision_id').notNull(),
    attachmentId: uuid('attachment_id').notNull(),
    mode: text('mode', { enum: HINT_RUN_MODES }).notNull(),
    status: text('status', { enum: HINT_RUN_STATUSES }).notNull().default('queued'),
    unavailableReason: text('unavailable_reason', { enum: HINT_UNAVAILABLE_REASONS }),
    checkIds: text('check_ids').array().notNull(),
    catalogueHash: text('catalogue_hash').notNull(),
    corpusVersion: text('corpus_version').notNull(),
    modelId: text('model_id').notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    hintCount: integer('hint_count').notNull().default(0),
    droppedCount: integer('dropped_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'ai_hint_runs_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    unique('ai_hint_runs_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    // A repeated request finds the run that is under way.
    uniqueIndex('ai_hint_runs_one_active_uq')
      .on(table.tenantId, table.projectId, table.attachmentId, table.mode, table.ownerOrgId)
      .where(sql`${table.status} in ('queued', 'running')`),
    index('ai_hint_runs_requester_idx').on(table.tenantId, table.requestedBy, table.createdAt),
    check('ai_hint_runs_mode_valid', inList(table.mode, HINT_RUN_MODES)),
    check('ai_hint_runs_status_valid', inList(table.status, HINT_RUN_STATUSES)),
    check('ai_hint_runs_reason_valid', inList(table.unavailableReason, HINT_UNAVAILABLE_REASONS)),
    ...grtPolicies(table, HINT_RUN_RECORD_TYPE),
  ],
).enableRLS();

export const aiHints = pgTable(
  'ai_hints',
  {
    ...scopeColumns(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    runId: uuid('run_id').notNull(),
    submittalRevisionId: uuid('submittal_revision_id').notNull(),
    attachmentId: uuid('attachment_id').notNull(),
    audience: text('audience', { enum: HINT_AUDIENCES }).notNull(),
    checkId: text('check_id').notNull(),
    category: text('category', { enum: HINT_CATEGORIES }).notNull(),
    message: text('message').notNull(),
    sheetRef: text('sheet_ref'),
    confidence: text('confidence', { enum: HINT_CONFIDENCES }).notNull(),
    status: text('status', { enum: HINT_STATUSES }).notNull().default('shown'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'ai_hints_run_fk',
      columns: [table.tenantId, table.projectId, table.runId],
      foreignColumns: [aiHintRuns.tenantId, aiHintRuns.projectId, aiHintRuns.id],
    }),
    unique('ai_hints_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    index('ai_hints_revision_idx').on(table.tenantId, table.projectId, table.submittalRevisionId),
    check('ai_hints_audience_valid', inList(table.audience, HINT_AUDIENCES)),
    check('ai_hints_category_valid', inList(table.category, HINT_CATEGORIES)),
    check('ai_hints_confidence_valid', inList(table.confidence, HINT_CONFIDENCES)),
    check('ai_hints_status_valid', inList(table.status, HINT_STATUSES)),
    check('ai_hints_message_length', sql`char_length(${table.message}) between 1 and 280`),
    ...grtPolicies(table, HINT_RECORD_TYPE),
  ],
).enableRLS();

/** The clause a hint rests on, by id and edition. Its words stay in the corpus. */
export const aiHintClauseRefs = pgTable(
  'ai_hint_clause_refs',
  {
    ...scopeColumns(),
    hintId: uuid('hint_id').notNull(),
    clauseId: text('clause_id').notNull(),
    codeId: text('code_id').notNull(),
    edition: text('edition').notNull(),
    clauseNumber: text('clause_number').notNull(),
    corpusVersion: text('corpus_version').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'ai_hint_clause_refs_hint_fk',
      columns: [table.tenantId, table.projectId, table.hintId],
      foreignColumns: [aiHints.tenantId, aiHints.projectId, aiHints.id],
    }),
    unique('ai_hint_clause_refs_once_uq').on(table.tenantId, table.hintId, table.clauseId),
    ...grtChildPolicies({ ...table, parentId: table.hintId }, HINT_RECORD_TYPE),
  ],
).enableRLS();

/** What each person said about a hint. No text of the document or of the hint (ADR-0008 H5). */
export const aiHintFeedback = pgTable(
  'ai_hint_feedback',
  {
    ...scopeColumns(),
    hintId: uuid('hint_id').notNull(),
    userId: uuid('user_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    verdict: text('verdict', { enum: HINT_FEEDBACK_VERDICTS }).notNull(),
    reasonCode: text('reason_code', { enum: HINT_REASON_CODES }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'ai_hint_feedback_hint_fk',
      columns: [table.tenantId, table.projectId, table.hintId],
      foreignColumns: [aiHints.tenantId, aiHints.projectId, aiHints.id],
    }),
    unique('ai_hint_feedback_once_uq').on(table.tenantId, table.hintId, table.userId),
    check('ai_hint_feedback_verdict_valid', inList(table.verdict, HINT_FEEDBACK_VERDICTS)),
    check('ai_hint_feedback_reason_valid', inList(table.reasonCode, HINT_REASON_CODES)),
    ...grtChildPolicies({ ...table, parentId: table.hintId }, HINT_RECORD_TYPE),
  ],
).enableRLS();

/**
 * How many runs one person asked for in one hour, across all projects. One row per person and
 * hour, raised in a single statement, so two requests at once cannot both take the last place.
 */
export const aiHintRateWindows = pgTable(
  'ai_hint_rate_windows',
  {
    tenantId: tenantIdColumn(),
    userId: uuid('user_id').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    runs: integer('runs').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'ai_hint_rate_windows_pk',
      columns: [table.tenantId, table.userId, table.windowStart],
    }),
    tenantPolicy(table),
  ],
).enableRLS();

/**
 * What the installation's verdicts add up to, per check. A verdict itself is seen only by the
 * company that gave it, so this holds the check and the verdict and no words and no company.
 */
export const aiHintCheckVerdicts = pgTable(
  'ai_hint_check_verdicts',
  {
    tenantId: tenantIdColumn(),
    hintId: uuid('hint_id').notNull(),
    userId: uuid('user_id').notNull(),
    checkId: text('check_id').notNull(),
    verdict: text('verdict', { enum: HINT_FEEDBACK_VERDICTS }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'ai_hint_check_verdicts_pk',
      columns: [table.tenantId, table.hintId, table.userId],
    }),
    index('ai_hint_check_verdicts_window_idx').on(table.tenantId, table.checkId, table.createdAt),
    check('ai_hint_check_verdicts_verdict_valid', inList(table.verdict, HINT_FEEDBACK_VERDICTS)),
    tenantPolicy(table),
  ],
).enableRLS();

/** Checks switched off or back on in this installation. A check with no row is on. */
export const aiHintCheckStates = pgTable(
  'ai_hint_check_states',
  {
    tenantId: tenantIdColumn(),
    checkId: text('check_id').notNull(),
    state: text('state', { enum: HINT_CHECK_STATES }).notNull(),
    reason: text('reason', { enum: HINT_CHECK_STATE_REASONS }).notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ name: 'ai_hint_check_states_pk', columns: [table.tenantId, table.checkId] }),
    check('ai_hint_check_states_state_valid', inList(table.state, HINT_CHECK_STATES)),
    check('ai_hint_check_states_reason_valid', inList(table.reason, HINT_CHECK_STATE_REASONS)),
    tenantPolicy(table),
  ],
).enableRLS();

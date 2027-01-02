import { DEFAULT_SUBMITTAL_OUTCOME_CODES } from '@pm/contracts';
import {
  COMMENT_LANGUAGES,
  DEVIATION_SEVERITIES,
  MARKUP_COLOURS,
  MARKUP_LIMITS,
  MARKUP_UNIT,
} from '@pm/contracts';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtAttachments } from '../../../platform/database/schema/attachments.js';
import { inList } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { users } from '../../../platform/database/schema/users.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
  grtWritePolicies,
} from '../../../platform/grants/grt-table.js';
import { INTERNAL_STEP_KEYS } from '../submittals/domain/review-chain.js';
import { ENDED_STATES } from '../submittals/domain/review-view.js';
import {
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalReviewSteps,
  submittalRevisions,
} from '../submittals/submittal.schema.js';

/** The letters of a step that sent the submittal back, as `hasEnded` reads their outcomes. */
const SENT_BACK_CODES = [
  DEFAULT_SUBMITTAL_OUTCOME_CODES.revise_and_resubmit,
  DEFAULT_SUBMITTAL_OUTCOME_CODES.rejected,
];

/**
 * Markup and review comments (docs/design/markup-and-stamps.md). A draft is private to the company
 * that wrote it (PRV): the submitter must never learn that one exists. A decision copies the drafts
 * of its step into the sealed tables (GRT children of the revision), which only ever gain rows, and
 * only in the transaction of that decision (the migration's triggers).
 */

/** What every row of the five tables names. */
const rowColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  submittalRevisionId: uuid('submittal_revision_id').notNull(),
  /** The engine's step, by id alone, as `submittal_review_steps` names it. */
  workflowStepId: uuid('workflow_step_id').notNull(),
});

const authorColumn = () => uuid('author_user_id').notNull();

const commentColumns = () => ({
  authorUserId: authorColumn(),
  body: text('body').notNull(),
  lang: text('lang').notNull(),
  anchorAttachmentId: uuid('anchor_attachment_id').references(() => grtAttachments.id, {
    onDelete: 'restrict',
  }),
  anchorPage: integer('anchor_page'),
  anchorX: integer('anchor_x'),
  anchorY: integer('anchor_y'),
  isDeviation: boolean('is_deviation').notNull().default(false),
  deviationSeverity: text('deviation_severity', { enum: DEVIATION_SEVERITIES }),
  specSectionRef: text('spec_section_ref'),
});

interface RowColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly submittalRevisionId: AnyPgColumn;
}

const revisionKey = (table: RowColumns, prefix: string) =>
  foreignKey({
    name: `${prefix}_revision_fk`,
    columns: [table.tenantId, table.projectId, table.submittalRevisionId],
    foreignColumns: [
      submittalRevisions.tenantId,
      submittalRevisions.projectId,
      submittalRevisions.id,
    ],
  });

const orgKey = (tenantId: AnyPgColumn, orgId: AnyPgColumn, name: string) =>
  foreignKey({
    name,
    columns: [tenantId, orgId],
    foreignColumns: [organisations.tenantId, organisations.id],
  });

const userKey = (tenantId: AnyPgColumn, userId: AnyPgColumn, name: string) =>
  foreignKey({
    name,
    columns: [tenantId, userId],
    foreignColumns: [users.tenantId, users.id],
  });

const commentChecks = (
  prefix: string,
  table: Record<
    | 'lang'
    | 'anchorAttachmentId'
    | 'anchorPage'
    | 'anchorX'
    | 'anchorY'
    | 'isDeviation'
    | 'deviationSeverity'
    | 'specSectionRef',
    AnyPgColumn
  >,
) => [
  check(
    `${prefix}_deviation_whole`,
    sql`${table.isDeviation} = (${table.deviationSeverity} is not null) and (${table.isDeviation} or ${table.specSectionRef} is null)`,
  ),
  check(
    `${prefix}_deviation_severity_valid`,
    inList(table.deviationSeverity, DEVIATION_SEVERITIES),
  ),
  check(`${prefix}_lang_valid`, inList(table.lang, COMMENT_LANGUAGES)),
  check(
    `${prefix}_anchor_whole`,
    sql`num_nonnulls(${table.anchorAttachmentId}, ${table.anchorPage}, ${table.anchorX}, ${table.anchorY}) in (0, 4)`,
  ),
  check(
    `${prefix}_anchor_on_page`,
    sql`${table.anchorPage} between 1 and ${sql.raw(String(MARKUP_LIMITS.page))} and ${table.anchorX} between 0 and ${sql.raw(String(MARKUP_UNIT))} and ${table.anchorY} between 0 and ${sql.raw(String(MARKUP_UNIT))}`,
  ),
];

/** PRV: the writing company alone, and only while it may write at all. */
export function draftPolicies(table: RowColumns & { readonly ownerOrgId: AnyPgColumn }) {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const own = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
  return [
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: own,
      withCheck: own,
    }),
    ...grtWritePolicies(),
  ];
}

const quoted = (values: Iterable<string>): SQL =>
  sql.raw([...values].map((value) => `'${value}'`).join(', '));

/**
 * A sealed row is read by its author's company, and by the other holders of the revision once the
 * round has ended; never what an internal check wrote. The same rule as for a decision's result
 * (`mayReadResult`, which the service also applies), here in the database so that no query can forget it. A company writes sealed
 * rows only in its own name.
 */
export function sealedPolicies(
  table: RowColumns & {
    readonly id: AnyPgColumn;
    readonly workflowStepId: AnyPgColumn;
    readonly authorOrgId: AnyPgColumn;
  },
) {
  // `case`, because a policy never uses OR (R9): the author's company, or else a released round.
  const released = sql`case when ${table.authorOrgId} = ${currentPartyOrgId} then true else exists (
      select 1 from ${submittalReviewSteps}
        join ${submittalRevisions}
          on ${submittalRevisions.tenantId} = ${submittalReviewSteps.tenantId}
         and ${submittalRevisions.id} = ${submittalReviewSteps.submittalRevisionId}
      where ${submittalReviewSteps.tenantId} = ${table.tenantId}
        and ${submittalReviewSteps.workflowStepId} = ${table.workflowStepId}
        and ${submittalReviewSteps.stepKey} not in (${quoted(INTERNAL_STEP_KEYS)})
        and case when (case when ${submittalRevisions.state} = 'withdrawn' then exists (
          select 1 from "submittal_review_steps" "back"
          where "back"."tenant_id" = ${submittalReviewSteps.tenantId}
            and "back"."submittal_revision_id" = ${submittalReviewSteps.submittalRevisionId}
            and "back"."code_letter" in (${quoted(SENT_BACK_CODES)})
            -- A review beside it that never answered: the withdrawal ended the round, not them.
            and not exists (
              select 1 from "submittal_review_steps" "beside"
              where "beside"."tenant_id" = "back"."tenant_id"
                and "beside"."submittal_revision_id" = "back"."submittal_revision_id"
                and "beside"."stage_index" = "back"."stage_index"
                and "beside"."code_letter" is null
            )
        ) else ${submittalRevisions.state} in (${quoted(ENDED_STATES)}) end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = ${submittalReviewSteps.tenantId}
            and "later"."submittal_revision_id" = ${submittalReviewSteps.submittalRevisionId}
            and "later"."organisation_id" = ${currentPartyOrgId}
            and "later"."step_key" not in (${quoted(INTERNAL_STEP_KEYS)})
            and "later"."stage_index" > ${submittalReviewSteps.stageIndex}
        ) end
    ) end`;
  return [
    ...grtChildPolicies(
      { ...table, parentId: table.submittalRevisionId },
      SUBMITTAL_REVISION_RECORD_TYPE,
    ),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.submittalRevisionId,
    }),
    pgPolicy('sealed_released', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: released,
    }),
    pgPolicy('sealed_own_org', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.authorOrgId} = ${currentPartyOrgId}`,
    }),
  ];
}

export const markupDrafts = pgTable(
  'markup_drafts',
  {
    ...rowColumns(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    authorUserId: authorColumn(),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => grtAttachments.id, { onDelete: 'restrict' }),
    /** `MarkupDocument` of `@pm/contracts`. */
    document: jsonb('document').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    revisionKey(table, 'markup_drafts'),
    orgKey(table.tenantId, table.ownerOrgId, 'markup_drafts_owner_org_fk'),
    userKey(table.tenantId, table.authorUserId, 'markup_drafts_author_fk'),
    // One layer per reviewer, file and step: two reviewers never write the same row.
    uniqueIndex('markup_drafts_layer_uq').on(
      table.tenantId,
      table.attachmentId,
      table.authorUserId,
      table.workflowStepId,
    ),
    index('markup_drafts_step_idx').on(table.tenantId, table.workflowStepId),
    check('markup_drafts_row_version_positive', sql`${table.rowVersion} >= 1`),
    ...draftPolicies(table),
  ],
).enableRLS();

export const reviewCommentDrafts = pgTable(
  'review_comment_drafts',
  {
    ...rowColumns(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    ...commentColumns(),
    /** Null leaves it to the code, decided at sealing. */
    requiresAction: boolean('requires_action'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    revisionKey(table, 'review_comment_drafts'),
    orgKey(table.tenantId, table.ownerOrgId, 'review_comment_drafts_owner_org_fk'),
    userKey(table.tenantId, table.authorUserId, 'review_comment_drafts_author_fk'),
    index('review_comment_drafts_revision_idx').on(table.tenantId, table.submittalRevisionId),
    ...commentChecks('review_comment_drafts', table),
    check('review_comment_drafts_row_version_positive', sql`${table.rowVersion} >= 1`),
    ...draftPolicies(table),
  ],
).enableRLS();

export const markupLayers = pgTable(
  'markup_layers',
  {
    ...rowColumns(),
    authorOrgId: uuid('author_org_id').notNull(),
    authorUserId: authorColumn(),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => grtAttachments.id, { onDelete: 'restrict' }),
    /** Of the canonical copy the layer was drawn on (RULINGS §19, §24). */
    canonicalSha256: text('canonical_sha256').notNull(),
    colourToken: text('colour_token').notNull(),
    sealedAt: timestamp('sealed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    revisionKey(table, 'markup_layers'),
    orgKey(table.tenantId, table.authorOrgId, 'markup_layers_author_org_fk'),
    userKey(table.tenantId, table.authorUserId, 'markup_layers_author_fk'),
    uniqueIndex('markup_layers_layer_uq').on(
      table.tenantId,
      table.attachmentId,
      table.authorUserId,
      table.workflowStepId,
    ),
    // What an annotation points at, so it cannot say another author, step or revision.
    unique('markup_layers_part_uq').on(
      table.tenantId,
      table.id,
      table.submittalRevisionId,
      table.workflowStepId,
      table.authorOrgId,
    ),
    index('markup_layers_revision_idx').on(table.tenantId, table.submittalRevisionId),
    check('markup_layers_sha256_format', sql`${table.canonicalSha256} ~ '^[0-9a-f]{64}$'`),
    check('markup_layers_colour_valid', inList(table.colourToken, MARKUP_COLOURS)),
    ...sealedPolicies(table),
  ],
).enableRLS();

export const markupAnnotations = pgTable(
  'markup_annotations',
  {
    ...rowColumns(),
    authorOrgId: uuid('author_org_id').notNull(),
    layerId: uuid('layer_id').notNull(),
    sortOrder: integer('sort_order').notNull(),
    pageNo: integer('page_no').notNull(),
    kind: text('kind').notNull(),
    geometry: jsonb('geometry').notNull(),
    text: text('text'),
  },
  (table) => [
    revisionKey(table, 'markup_annotations'),
    foreignKey({
      name: 'markup_annotations_layer_fk',
      columns: [
        table.tenantId,
        table.layerId,
        table.submittalRevisionId,
        table.workflowStepId,
        table.authorOrgId,
      ],
      foreignColumns: [
        markupLayers.tenantId,
        markupLayers.id,
        markupLayers.submittalRevisionId,
        markupLayers.workflowStepId,
        markupLayers.authorOrgId,
      ],
    }),
    uniqueIndex('markup_annotations_order_uq').on(table.tenantId, table.layerId, table.sortOrder),
    index('markup_annotations_revision_idx').on(table.tenantId, table.submittalRevisionId),
    check(
      'markup_annotations_kind_valid',
      inList(table.kind, ['pen', 'highlight', 'rectangle', 'cloud', 'arrow', 'text', 'callout']),
    ),
    check(
      'markup_annotations_page_valid',
      sql`${table.pageNo} between 1 and ${sql.raw(String(MARKUP_LIMITS.page))}`,
    ),
    ...sealedPolicies(table),
  ],
).enableRLS();

export const reviewComments = pgTable(
  'review_comments',
  {
    ...rowColumns(),
    authorOrgId: uuid('author_org_id').notNull(),
    ...commentColumns(),
    requiresAction: boolean('requires_action').notNull(),
    /** What the register of deviations answered, if it kept the flag. */
    deviationRef: text('deviation_ref'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    sealedAt: timestamp('sealed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    revisionKey(table, 'review_comments'),
    orgKey(table.tenantId, table.authorOrgId, 'review_comments_author_org_fk'),
    userKey(table.tenantId, table.authorUserId, 'review_comments_author_fk'),
    index('review_comments_revision_idx').on(table.tenantId, table.submittalRevisionId),
    ...commentChecks('review_comments', table),
    ...sealedPolicies(table),
  ],
).enableRLS();

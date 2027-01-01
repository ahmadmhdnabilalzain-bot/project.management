import { MARKUP_LIMITS, POINT_RESPONSES, POINT_VERDICTS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtAttachments } from '../../../platform/database/schema/attachments.js';
import { inList } from '../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { users } from '../../../platform/database/schema/users.js';
import { grtChildPolicies, grtCopyReadsOnlyPolicies } from '../../../platform/grants/grt-table.js';
import {
  draftPolicies,
  markupAnnotations,
  reviewComments,
  sealedPolicies,
} from '../markup/markup.schema.js';
import {
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalRevisions,
} from '../submittals/submittal.schema.js';

/**
 * Closing out review comments and marks (docs/design/comment-closeout.md). A point is a sealed
 * comment or mark, named by `comment_id` or `annotation_id`; neither is ever changed here.
 */

/** What all three tables name: the revision the row belongs to, and the point. */
const rowColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  submittalRevisionId: uuid('submittal_revision_id').notNull(),
  commentId: uuid('comment_id').references(() => reviewComments.id, { onDelete: 'restrict' }),
  annotationId: uuid('annotation_id').references(() => markupAnnotations.id, {
    onDelete: 'restrict',
  }),
});

interface RowColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly submittalRevisionId: AnyPgColumn;
  readonly commentId: AnyPgColumn;
  readonly annotationId: AnyPgColumn;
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

const onePoint = (table: RowColumns, prefix: string) =>
  check(`${prefix}_one_point`, sql`num_nonnulls(${table.commentId}, ${table.annotationId}) = 1`);

/** One row for a point in each `within`; NULLs are distinct, so each index covers its own kind. */
const oncePerPoint = (table: RowColumns, prefix: string, within: AnyPgColumn) => [
  uniqueIndex(`${prefix}_comment_uq`).on(table.tenantId, within, table.commentId),
  uniqueIndex(`${prefix}_annotation_uq`).on(table.tenantId, within, table.annotationId),
];

/** What the submitting company did about a point, written on the draft of its next revision. */
export const submittalPointAnswers = pgTable(
  'submittal_point_answers',
  {
    ...rowColumns(),
    authorOrgId: uuid('author_org_id').notNull(),
    authorUserId: uuid('author_user_id').notNull(),
    response: text('response').notNull(),
    body: text('body').notNull(),
    /** A file of the same revision that shows it, and the page. */
    attachmentId: uuid('attachment_id').references(() => grtAttachments.id, {
      onDelete: 'restrict',
    }),
    pageNo: integer('page_no'),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    revisionKey(table, 'submittal_point_answers'),
    foreignKey({
      name: 'submittal_point_answers_org_fk',
      columns: [table.tenantId, table.authorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'submittal_point_answers_author_fk',
      columns: [table.tenantId, table.authorUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...oncePerPoint(table, 'submittal_point_answers', table.submittalRevisionId),
    onePoint(table, 'submittal_point_answers'),
    check('submittal_point_answers_response_valid', inList(table.response, POINT_RESPONSES)),
    check(
      'submittal_point_answers_page_valid',
      sql`${table.pageNo} between 1 and ${sql.raw(String(MARKUP_LIMITS.page))}`,
    ),
    check('submittal_point_answers_row_version_positive', sql`${table.rowVersion} >= 1`),
    ...grtChildPolicies(
      { ...table, parentId: table.submittalRevisionId },
      SUBMITTAL_REVISION_RECORD_TYPE,
    ),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.submittalRevisionId,
    }),
    pgPolicy('answer_own_org_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.authorOrgId} = ${currentPartyOrgId}`,
    }),
    pgPolicy('answer_own_org_update', {
      as: 'restrictive',
      for: 'update',
      to: 'pm_app',
      using: sql`${table.authorOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.authorOrgId} = ${currentPartyOrgId}`,
    }),
    pgPolicy('answer_own_org_delete', {
      as: 'restrictive',
      for: 'delete',
      to: 'pm_app',
      using: sql`${table.authorOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();

/**
 * What the holder of the open step says of an answer, before the decision. PRV, and one for the
 * point and the step, not for the person: a colleague can change what somebody who left wrote.
 */
export const submittalPointVerdictDrafts = pgTable(
  'submittal_point_verdict_drafts',
  {
    ...rowColumns(),
    workflowStepId: uuid('workflow_step_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    authorUserId: uuid('author_user_id').notNull(),
    verdict: text('verdict').notNull(),
    note: text('note'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    revisionKey(table, 'submittal_point_verdict_drafts'),
    foreignKey({
      name: 'submittal_point_verdict_drafts_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'submittal_point_verdict_drafts_author_fk',
      columns: [table.tenantId, table.authorUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...oncePerPoint(table, 'submittal_point_verdict_drafts', table.workflowStepId),
    index('submittal_point_verdict_drafts_step_idx').on(table.tenantId, table.workflowStepId),
    onePoint(table, 'submittal_point_verdict_drafts'),
    check('submittal_point_verdict_drafts_valid', inList(table.verdict, POINT_VERDICTS)),
    check('submittal_point_verdict_drafts_row_version_positive', sql`${table.rowVersion} >= 1`),
    ...draftPolicies(table),
  ],
).enableRLS();

/** Sealed by the decision, insert only, and told as the outcome of its step is. */
export const submittalPointVerdicts = pgTable(
  'submittal_point_verdicts',
  {
    ...rowColumns(),
    workflowStepId: uuid('workflow_step_id').notNull(),
    authorOrgId: uuid('author_org_id').notNull(),
    authorUserId: uuid('author_user_id').notNull(),
    verdict: text('verdict').notNull(),
    note: text('note'),
    sealedAt: timestamp('sealed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    revisionKey(table, 'submittal_point_verdicts'),
    foreignKey({
      name: 'submittal_point_verdicts_org_fk',
      columns: [table.tenantId, table.authorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'submittal_point_verdicts_author_fk',
      columns: [table.tenantId, table.authorUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...oncePerPoint(table, 'submittal_point_verdicts', table.workflowStepId),
    index('submittal_point_verdicts_revision_idx').on(table.tenantId, table.submittalRevisionId),
    onePoint(table, 'submittal_point_verdicts'),
    check('submittal_point_verdicts_valid', inList(table.verdict, POINT_VERDICTS)),
    ...sealedPolicies(table),
  ],
).enableRLS();

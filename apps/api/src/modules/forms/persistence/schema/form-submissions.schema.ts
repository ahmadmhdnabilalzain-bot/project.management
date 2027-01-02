import { FORM_SUBMISSION_LIMITS, FORM_SUBMISSION_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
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
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../../platform/database/schema/actor-keys.js';
import { grtAttachments } from '../../../../platform/database/schema/attachments.js';
import {
  actorColumns,
  inList,
  tenantIdColumn,
} from '../../../../platform/database/schema/common.js';
import { organisations } from '../../../../platform/database/schema/organisations.js';
import { locationNodes } from '../../../../platform/database/schema/project-structure.js';
import { projects } from '../../../../platform/database/schema/projects.js';
import { currentPartyOrgId } from '../../../../platform/database/schema/current-scope.js';
import { APP_ROLE } from '../../../../platform/grants/grant-roles.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
  grtPolicies,
} from '../../../../platform/grants/grt-table.js';
import { formVersion } from './form-templates.schema.js';

/**
 * Filled-in forms (design forms-builder §4.2), class GRT. The working row, with its draft, is the
 * filling company's alone by row security. What another company may be given a copy of is the
 * submitted revisions, which carry all that is needed to list and read them.
 */
export const FORM_SUBMISSION_RECORD_TYPE = 'form_submission';

const at = (name: string) => timestamp(name, { withTimezone: true });
const valuesWithinLimit = (column: unknown) =>
  sql`octet_length(${column}::text) <= ${sql.raw(String(FORM_SUBMISSION_LIMITS.valuesBytes))}`;

export const formSubmissions = pgTable(
  'form_submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    ...actorColumns(),
    definitionId: uuid('definition_id').notNull(),
    /** The version it was started on, kept for its whole life. */
    versionId: uuid('version_id').notNull(),
    /**
     * From `NumberingService` when it is started, and never changed. Drafts are not deleted, so the
     * series has no gaps, and the signature of the first submission already names it.
     */
    ref: text('ref').notNull(),
    status: text('status', { enum: FORM_SUBMISSION_STATUSES }).notNull().default('draft'),
    /** The latest submitted revision; 0 before the first. */
    revisionNo: integer('revision_no').notNull().default(0),
    /** The answers being worked on. Null once submitted: the revision holds them. */
    draftValues: jsonb('draft_values').$type<Record<string, unknown>>(),
    /** Why the draft replaces the latest revision; null for a first draft. */
    correctionReason: text('correction_reason'),
    locationNodeId: uuid('location_node_id'),
    submittedAt: at('submitted_at'),
  },
  (table) => [
    foreignKey({
      name: 'form_submissions_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'form_submissions_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'form_submissions_version_fk',
      columns: [table.tenantId, table.definitionId, table.versionId],
      foreignColumns: [formVersion.tenantId, formVersion.definitionId, formVersion.id],
    }),
    foreignKey({
      name: 'form_submissions_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    ...actorForeignKeys(table, 'form_submissions'),
    unique('form_submissions_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('form_submissions_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('form_submissions_log_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    index('form_submissions_version_idx').on(table.tenantId, table.definitionId, table.versionId),
    check('form_submissions_row_version_positive', sql`${table.rowVersion} >= 1`),
    check('form_submissions_status_valid', inList(table.status, FORM_SUBMISSION_STATUSES)),
    check('form_submissions_revision_no_valid', sql`${table.revisionNo} >= 0`),
    check(
      'form_submissions_draft_or_submitted',
      sql`(${table.status} = 'draft') = (${table.draftValues} is not null)
        and (${table.revisionNo} = 0) = (${table.submittedAt} is null)
        and (${table.status} = 'draft' or ${table.revisionNo} >= 1)`,
    ),
    check(
      'form_submissions_correction_reason',
      sql`(${table.correctionReason} is not null) = (${table.status} = 'draft' and ${table.revisionNo} >= 1)
        and char_length(${table.correctionReason}) <= ${sql.raw(String(FORM_SUBMISSION_LIMITS.reason))}`,
    ),
    check('form_submissions_values_size', valuesWithinLimit(table.draftValues)),
    // A grant is not enough for the working row: it holds the draft.
    pgPolicy('form_submissions_owner_only', {
      as: 'restrictive',
      for: 'all',
      to: APP_ROLE,
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    ...grtPolicies(table, FORM_SUBMISSION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: FORM_SUBMISSION_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();

/** What was submitted, revision by revision. Append only: a correction is a new row. */
export const formSubmissionRevisions = pgTable(
  'form_submission_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    submissionId: uuid('submission_id').notNull(),
    revisionNo: integer('revision_no').notNull(),
    /** The canonical answers, calculated fields included and hidden ones left out. */
    values: jsonb('values').$type<Record<string, unknown>>().notNull(),
    sha256: text('sha256').notNull(),
    correctionReason: text('correction_reason'),
    submittedAt: at('submitted_at').notNull().defaultNow(),
    submittedBy: uuid('submitted_by').notNull(),
    /** The filling company: the only one that submits, and a form never changes hands. */
    orgId: uuid('org_id').notNull(),
    signatureEventId: uuid('signature_event_id'),
    // Copied from the form, where another company cannot read them.
    ref: text('ref').notNull(),
    definitionId: uuid('definition_id').notNull(),
    versionId: uuid('version_id').notNull(),
    /** The place this revision is about. */
    locationNodeId: uuid('location_node_id'),
    submissionCreatedAt: at('submission_created_at').notNull(),
  },
  (table) => [
    unique('form_submission_revisions_no_uq').on(
      table.tenantId,
      table.submissionId,
      table.revisionNo,
    ),
    foreignKey({
      name: 'form_submission_revisions_parent_fk',
      columns: [table.tenantId, table.projectId, table.submissionId],
      foreignColumns: [formSubmissions.tenantId, formSubmissions.projectId, formSubmissions.id],
    }),
    foreignKey({
      name: 'form_submission_revisions_org_fk',
      columns: [table.tenantId, table.orgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'form_submission_revisions_version_fk',
      columns: [table.tenantId, table.definitionId, table.versionId],
      foreignColumns: [formVersion.tenantId, formVersion.definitionId, formVersion.id],
    }),
    foreignKey({
      name: 'form_submission_revisions_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    // The log as another company reads it: newest form first.
    index('form_submission_revisions_log_idx').on(
      table.tenantId,
      table.projectId,
      table.submissionCreatedAt,
      table.submissionId,
    ),
    check('form_submission_revisions_no_positive', sql`${table.revisionNo} >= 1`),
    check(
      'form_submission_revisions_reason',
      sql`(${table.correctionReason} is null) = (${table.revisionNo} = 1)`,
    ),
    check('form_submission_revisions_hash_valid', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check('form_submission_revisions_values_size', valuesWithinLimit(table.values)),
    ...grtChildPolicies({ ...table, parentId: table.submissionId }, FORM_SUBMISSION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, {
      type: FORM_SUBMISSION_RECORD_TYPE,
      id: table.submissionId,
    }),
  ],
).enableRLS();

/**
 * A file of a filled-in form is a row another company reads only once a submitted revision names
 * it, so that a draft, an opened correction included, stays with its company. Submitting writes the
 * revision, which shares the file in the same transaction.
 */
export const formSubmissionDraftFiles = pgPolicy('grt_form_submission_drafts', {
  as: 'restrictive',
  for: 'select',
  to: 'pm_app',
  using: sql`case when ${grtAttachments.recordType} = 'form_submission'
      and ${grtAttachments.uploadedOrgId} is distinct from ${currentPartyOrgId}
    then exists (
      select 1 from form_submission_revisions r
      where r.tenant_id = ${grtAttachments.tenantId}
        and r.project_id = ${grtAttachments.projectId}
        and r.submission_id = ${grtAttachments.recordId}
        and jsonb_path_exists(r."values", '$.** ? (@ == $file)',
          jsonb_build_object('file', ${grtAttachments.id}))
    )
    else true end`,
}).link(grtAttachments);

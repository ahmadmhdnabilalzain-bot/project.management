import { SUBMITTAL_FILE_ROLES } from '@pm/contracts';
import { type SQL, sql } from 'drizzle-orm';
import {
  date,
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../platform/database/schema/actor-keys.js';
import { grtAttachments } from '../../../platform/database/schema/attachments.js';
import { actorColumns, inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { locationNodes, wbsNodes } from '../../../platform/database/schema/project-structure.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { users } from '../../../platform/database/schema/users.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
  grtPolicies,
} from '../../../platform/grants/grt-table.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import { INTERNAL_STEP_KEYS } from './domain/review-chain.js';
import { SUBMITTAL_KINDS } from './domain/submittal-requirements.js';
import { SUBMITTAL_STATES } from './domain/submittal-state.js';

/**
 * Submittals (design 02 §2.4.1), class GRT: a company reads a row only while it holds a grant on
 * that record. A submittal and each of its revisions are granted separately, so a draft revision is
 * read by its owner alone even after earlier revisions were shared. No money column, ever.
 *
 * The submittal row holds only what every holder may see at any time (number, kind, owner). Whatever
 * a new draft can change (state, titles, discipline, location, work package, subcontractor, version)
 * is on the revision, so a reviewer of revision 1 learns nothing about a private revision 2.
 */

export const SUBMITTAL_RECORD_TYPE = 'submittal';
export const SUBMITTAL_REVISION_RECORD_TYPE = 'submittal_revision';

/** A revision's own state; `discarded` is a draft its owner threw away. */
export const REVISION_STATES = [...SUBMITTAL_STATES, 'discarded'] as const;
export type RevisionState = (typeof REVISION_STATES)[number];

const recordColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  /** The submitting company. A record-only subcontractor is named, never the owner (L-061). */
  ownerOrgId: uuid('owner_org_id').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ...actorColumns(),
});

interface RecordColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly ownerOrgId: AnyPgColumn;
  readonly createdBy: AnyPgColumn;
  readonly updatedBy: AnyPgColumn;
  readonly rowVersion: AnyPgColumn;
}

const recordKeys = (table: RecordColumns, prefix: string) => [
  foreignKey({
    name: `${prefix}_project_fk`,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }),
  foreignKey({
    name: `${prefix}_owner_org_fk`,
    columns: [table.tenantId, table.ownerOrgId],
    foreignColumns: [organisations.tenantId, organisations.id],
  }),
  ...actorForeignKeys(table, prefix),
  check(`${prefix}_row_version_positive`, sql`${table.rowVersion} >= 1`),
];

const blankOrNull = (column: AnyPgColumn): SQL => sql`coalesce(btrim(${column}), '') = ''`;

export const submittals = pgTable(
  'submittals',
  {
    ...recordColumns(),
    /** From `NumberingService` at the first submit; null on a draft and never changed after. */
    ref: text('ref'),
    kind: text('kind').notNull(),
    /** The person on the submitting side who answers comment actions. */
    handlerUserId: uuid('handler_user_id').notNull(),
    /**
     * The last withdrawal. A revision made before it reads as withdrawn, so a company that holds
     * only an older one is told too; a later revision shows its own state to whoever is given it.
     */
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    ...recordKeys(table, 'submittals'),
    unique('submittals_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    // A revision's key carries the owner, so no company files a revision under another's submittal.
    unique('submittals_owner_uq').on(table.tenantId, table.projectId, table.ownerOrgId, table.id),
    uniqueIndex('submittals_ref_uq')
      .on(table.tenantId, table.projectId, table.ref)
      .where(sql`${table.ref} is not null`),
    index('submittals_register_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    foreignKey({
      name: 'submittals_handler_fk',
      columns: [table.tenantId, table.handlerUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('submittals_kind_valid', inList(table.kind, SUBMITTAL_KINDS)),
    // A numbered record is never deleted: it is withdrawn, and the number is never reused.
    check(
      'submittals_numbered_not_deleted',
      sql`${table.deletedAt} is null or ${table.ref} is null`,
    ),
    ...grtPolicies(table, SUBMITTAL_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: SUBMITTAL_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();

export const submittalRevisions = pgTable(
  'submittal_revisions',
  {
    ...recordColumns(),
    submittalId: uuid('submittal_id').notNull(),
    revisionNo: integer('revision_no').notNull(),
    state: text('state').notNull().default('draft'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    specSection: text('spec_section'),
    countryOfOrigin: text('country_of_origin'),
    drawingRef: text('drawing_ref'),
    disciplineCode: text('discipline_code'),
    wbsNodeId: uuid('wbs_node_id'),
    locationNodeId: uuid('location_node_id'),
    subcontractorOrgId: uuid('subcontractor_org_id'),
    workflowInstanceId: uuid('workflow_instance_id'),
    workflowCycle: integer('workflow_cycle'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** A date in the UAE, fixed when the revision is sent (trigger: it never moves afterwards). */
    reviewDueOn: date('review_due_on'),
    /** Fixed by the decision that sent the revision back (trigger: it never changes). */
    resubmissionDueOn: date('resubmission_due_on'),
    /** Everyone who created or edited this draft. Written by a trigger alone; none may review it. */
    contributorIds: uuid('contributor_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
  },
  (table) => [
    ...recordKeys(table, 'submittal_revisions'),
    foreignKey({
      name: 'submittal_revisions_submittal_fk',
      columns: [table.tenantId, table.projectId, table.submittalId],
      foreignColumns: [submittals.tenantId, submittals.projectId, submittals.id],
    }),
    foreignKey({
      name: 'submittal_revisions_owner_submittal_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.submittalId],
      foreignColumns: [
        submittals.tenantId,
        submittals.projectId,
        submittals.ownerOrgId,
        submittals.id,
      ],
    }),
    foreignKey({
      name: 'submittal_revisions_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }),
    foreignKey({
      name: 'submittal_revisions_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    foreignKey({
      name: 'submittal_revisions_subcontractor_fk',
      columns: [table.tenantId, table.subcontractorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    // Markup and signatures point at a revision with its tenant and project.
    unique('submittal_revisions_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    // What a drawing revision refers to: the key carries the owner, so it names only its own.
    unique('submittal_revisions_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.id,
    ),
    uniqueIndex('submittal_revisions_one_draft_uq')
      .on(table.tenantId, table.submittalId)
      .where(sql`${table.state} = 'draft'`),
    unique('submittal_revisions_number_uq').on(table.tenantId, table.submittalId, table.revisionNo),
    unique('submittal_revisions_workflow_uq').on(
      table.tenantId,
      table.workflowInstanceId,
      table.workflowCycle,
    ),
    check('submittal_revisions_number_positive', sql`${table.revisionNo} >= 1`),
    check('submittal_revisions_state_valid', inList(table.state, REVISION_STATES)),
    check(
      'submittal_revisions_discipline_code_valid',
      sql`${table.disciplineCode} ~ '^[A-Z0-9]{1,10}$'`,
    ),
    check(
      'submittal_revisions_title_present',
      sql`not (${blankOrNull(table.titleEn)} and ${blankOrNull(table.titleAr)})`,
    ),
    check('submittal_revisions_country_valid', sql`${table.countryOfOrigin} ~ '^[A-Z]{2}$'`),
    check(
      'submittal_revisions_workflow_pair',
      sql`(${table.workflowInstanceId} is null) = (${table.workflowCycle} is null)`,
    ),
    ...grtPolicies(table, SUBMITTAL_REVISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(
      table,
      { type: SUBMITTAL_REVISION_RECORD_TYPE, id: table.id },
      { type: SUBMITTAL_RECORD_TYPE, id: table.submittalId },
    ),
  ],
).enableRLS();

/**
 * What each uploaded file of a revision is. A part of the revision: whoever reads the revision reads
 * it. The migration's trigger ties the file to the revision and freezes the row with it.
 */
/**
 * The row of a step inside the originator's own company (who checked, and the letter it gave) is
 * read by the originator of the revision alone.
 */
function internalStepsPolicy(table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly submittalRevisionId: AnyPgColumn;
  readonly stepKey: AnyPgColumn;
}) {
  const internal = sql.raw([...INTERNAL_STEP_KEYS].map((key) => `'${key}'`).join(', '));
  return pgPolicy('internal_step_originator_read', {
    as: 'restrictive',
    for: 'select',
    to: 'pm_app',
    using: sql`not (${table.stepKey} in (${internal}) and not exists (
      select 1 from ${recordPartyGrant}
      where ${recordPartyGrant.tenantId} = ${table.tenantId}
        and ${recordPartyGrant.projectId} = ${table.projectId}
        and ${recordPartyGrant.recordType} = ${sql.raw(`'${SUBMITTAL_REVISION_RECORD_TYPE}'`)}
        and ${recordPartyGrant.recordId} = ${table.submittalRevisionId}
        and ${recordPartyGrant.orgId} = ${currentPartyOrgId}
        and ${recordPartyGrant.grantRole} = 'originator'
    ))`,
  });
}

/**
 * Which company each opened step of a review waits for, and the code letter it gave. Status, times
 * and outcome stay on the engine's row (design 02 §2.4.1).
 */
export const submittalReviewSteps = pgTable(
  'submittal_review_steps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    submittalRevisionId: uuid('submittal_revision_id').notNull(),
    /** The engine's step, by id alone: its table depends on the record class. */
    workflowStepId: uuid('workflow_step_id').notNull(),
    stepKey: text('step_key').notNull(),
    stageIndex: integer('stage_index').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    codeLetter: text('code_letter'),
    /** Set by a trigger when the letter is filled: the transaction that may seal the step's markup. */
    sealedAt: timestamp('sealed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('submittal_review_steps_step_uq').on(table.tenantId, table.workflowStepId),
    index('submittal_review_steps_revision_idx').on(table.tenantId, table.submittalRevisionId),
    foreignKey({
      name: 'submittal_review_steps_revision_fk',
      columns: [table.tenantId, table.projectId, table.submittalRevisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.id,
      ],
    }),
    foreignKey({
      name: 'submittal_review_steps_organisation_fk',
      columns: [table.tenantId, table.organisationId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check('submittal_review_steps_code_valid', sql`${table.codeLetter} ~ '^[A-Z0-9]{1,3}$'`),
    internalStepsPolicy(table),
    ...grtChildPolicies(
      { ...table, parentId: table.submittalRevisionId },
      SUBMITTAL_REVISION_RECORD_TYPE,
    ),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.submittalRevisionId,
    }),
  ],
).enableRLS();

export const submittalFiles = pgTable(
  'submittal_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    submittalRevisionId: uuid('submittal_revision_id').notNull(),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => grtAttachments.id, { onDelete: 'restrict' }),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    // One file has one role.
    uniqueIndex('submittal_files_attachment_uq').on(table.tenantId, table.attachmentId),
    index('submittal_files_revision_idx').on(table.tenantId, table.submittalRevisionId),
    foreignKey({
      name: 'submittal_files_revision_fk',
      columns: [table.tenantId, table.projectId, table.submittalRevisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.id,
      ],
    }),
    foreignKey({
      name: 'submittal_files_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('submittal_files_role_valid', inList(table.role, SUBMITTAL_FILE_ROLES)),
    ...grtChildPolicies(
      { ...table, parentId: table.submittalRevisionId },
      SUBMITTAL_REVISION_RECORD_TYPE,
    ),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.submittalRevisionId,
    }),
  ],
).enableRLS();

/**
 * The submitter's answer to a reviewer's question (ADR-0014 D3). Insert only. The engine keeps the
 * question on its step and names the answer by this row's id.
 */
export const submittalClarificationAnswers = pgTable(
  'submittal_clarification_answers',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    submittalRevisionId: uuid('submittal_revision_id').notNull(),
    workflowStepId: uuid('workflow_step_id').notNull(),
    answer: text('answer').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    index('submittal_clarification_answers_revision_idx').on(
      table.tenantId,
      table.submittalRevisionId,
    ),
    foreignKey({
      name: 'submittal_clarification_answers_revision_fk',
      columns: [table.tenantId, table.projectId, table.submittalRevisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.id,
      ],
    }),
    ...grtChildPolicies(
      { ...table, parentId: table.submittalRevisionId },
      SUBMITTAL_REVISION_RECORD_TYPE,
    ),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.submittalRevisionId,
    }),
  ],
).enableRLS();

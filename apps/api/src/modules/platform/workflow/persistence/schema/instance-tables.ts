import {
  WORKFLOW_CLOSE_OUTCOMES,
  WORKFLOW_INSTANCE_STATUSES,
  WORKFLOW_STEP_OUTCOMES,
  WORKFLOW_STEP_STATUSES,
  WORKFLOW_SYSTEM_WITHDRAW_REASONS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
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
import { inList, tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import {
  conClassPolicy,
  grtClassPolicy,
  pmWorkflowDefiner,
  submitterDefinerPolicy,
  tenantProjectScope,
} from './scope.js';
import {
  grtCopyReadsOnlyPolicies,
  grtDefinerPolicy,
  grtInternalDecisionPolicy,
  grtWritePolicies,
} from '../../../../../platform/grants/grt-table.js';
import type { ClarificationEntry } from '../../domain/state.js';
import { workflowTemplateVersion } from './template.js';

/**
 * Instance, step and decision tables, one family per record class (ADR-0014 D9, rule R9: one
 * class per table). The record's class decides the family:
 *
 * - `workflow_*`      WSH, visible to the whole project (no policy beyond tenant and project);
 * - `grt_workflow_*`  GRT, visible to organisations holding a grant on the record;
 * - `con_workflow_*`  CON, visible to participants of the contract the record belongs to.
 *
 * Child rows repeat the class key of their instance (`record_type` and `record_id` for GRT,
 * `contract_id` for CON) and reach the instance by a composite foreign key that includes it,
 * so a child can never carry a different scope than its instance, and each class policy is a
 * self-contained predicate on the row it protects.
 *
 * Money never sits in a WSH or GRT row (R7): the commercial facts column exists only on
 * `con_workflow_instance`, and the engine keeps amounts nowhere else.
 */

const instanceColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  templateKey: text('template_key').notNull(),
  templateVersion: integer('template_version').notNull(),
  cycle: integer('cycle').notNull().default(1),
  status: text('status').notNull().default('open'),
  closeOutcome: text('close_outcome'),
  decisiveOutcome: text('decisive_outcome'),
  closedBy: text('closed_by'),
  closeReasonCode: text('close_reason_code'),
  submitterId: uuid('submitter_id').notNull(),
  submitterOrganisationId: uuid('submitter_organisation_id').notNull(),
  /** Everyone who submitted any cycle of this instance or of the revisions before it (maker-checker). */
  submitterIds: jsonb('submitter_ids').notNull(),
  /** Who decided which step in the instances this one follows (maker-checker). Never updated. */
  priorActors: jsonb('prior_actors')
    .notNull()
    .default(sql`'[]'::jsonb`),
  factsPublic: jsonb('facts_public')
    .notNull()
    .default(sql`'{}'::jsonb`),
  plan: jsonb('plan')
    .notNull()
    .default(sql`'{}'::jsonb`),
  extraConstraints: jsonb('extra_constraints')
    .notNull()
    .default(sql`'[]'::jsonb`),
  deemedProvision: boolean('deemed_provision').notNull().default(false),
  rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
  /** The closed instance of the same record that this one follows; null for a record's first (ER-9). */
  previousInstanceId: uuid('previous_instance_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The column objects the table callback hands out: every key of the builder map, as a column. */
type Columns<T> = { readonly [K in keyof T]: AnyPgColumn };
type InstanceColumns = Columns<ReturnType<typeof instanceColumns>>;

/** Constraints every instance table shares. `prefix` keeps constraint names unique and under 63 characters. */
/** For `workflow_stuck_instances()`: the operator's check reads one tenant, across its projects. */
const stuckReadPolicy = (table: { readonly tenantId: AnyPgColumn }) =>
  pgPolicy('definer_stuck_read', {
    as: 'permissive',
    for: 'select',
    to: pmWorkflowDefiner,
    using: sql`${table.tenantId} = ${currentTenantId}`,
  });

const instanceChecks = (prefix: string, table: InstanceColumns) => [
  check(`${prefix}_status_valid`, inList(table.status, WORKFLOW_INSTANCE_STATUSES)),
  check(
    `${prefix}_close_outcome_valid`,
    sql`${table.closeOutcome} is null or ${inList(table.closeOutcome, WORKFLOW_CLOSE_OUTCOMES)}`,
  ),
  check(
    `${prefix}_closed_has_outcome`,
    sql`(${table.status} = 'closed') = (${table.closeOutcome} is not null)`,
  ),
  check(
    `${prefix}_closed_by_valid`,
    sql`${table.closedBy} is null or ${table.closedBy} in ('user', 'system')`,
  ),
  check(
    `${prefix}_close_reason_valid`,
    sql`${table.closeReasonCode} is null or ${inList(table.closeReasonCode, WORKFLOW_SYSTEM_WITHDRAW_REASONS)}`,
  ),
  check(
    `${prefix}_close_reason_required`,
    sql`(${table.closeReasonCode} is not null) = (${table.closeOutcome} is not distinct from 'withdrawn' and ${table.closedBy} is not distinct from 'system')`,
  ),
  check(`${prefix}_cycle_positive`, sql`${table.cycle} >= 1`),
  check(`${prefix}_prior_actors_array`, sql`jsonb_typeof(${table.priorActors}) = 'array'`),
  check(
    `${prefix}_submitters_include_current`,
    sql`jsonb_typeof(${table.submitterIds}) = 'array' and ${table.submitterIds} ? ${table.submitterId}::text`,
  ),
  check(`${prefix}_row_version_positive`, sql`${table.rowVersion} >= 1`),
  foreignKey({
    name: `${prefix}_project_fk`,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }).onDelete('restrict'),
  foreignKey({
    name: `${prefix}_template_fk`,
    columns: [table.tenantId, table.templateKey, table.templateVersion],
    foreignColumns: [
      workflowTemplateVersion.tenantId,
      workflowTemplateVersion.templateKey,
      workflowTemplateVersion.version,
    ],
  }).onDelete('restrict'),
  // The instances of one record form one chain (ER-9): a resubmission is a new cycle of the same
  // instance, and only a revision after a closed instance adds a link. The three unique indexes
  // hold that under any race, and for rows the caller's class policy hides.
  uniqueIndex(`${prefix}_record_open_uq`)
    .on(table.tenantId, table.recordType, table.recordId)
    .where(sql`${table.status} <> 'closed'`),
  uniqueIndex(`${prefix}_record_first_uq`)
    .on(table.tenantId, table.recordType, table.recordId)
    .where(sql`${table.previousInstanceId} is null`),
  uniqueIndex(`${prefix}_previous_uq`).on(table.tenantId, table.previousInstanceId),
  unique(`${prefix}_chain_uq`).on(
    table.tenantId,
    table.projectId,
    table.recordType,
    table.recordId,
    table.id,
  ),
  foreignKey({
    name: `${prefix}_previous_fk`,
    columns: [
      table.tenantId,
      table.projectId,
      table.recordType,
      table.recordId,
      table.previousInstanceId,
    ],
    foreignColumns: [table.tenantId, table.projectId, table.recordType, table.recordId, table.id],
  }).onDelete('restrict'),
  check(`${prefix}_previous_not_self`, sql`${table.previousInstanceId} <> ${table.id}`),
  index(`${prefix}_project_status_idx`).on(table.tenantId, table.projectId, table.status),
];

export const workflowInstance = pgTable('workflow_instance', instanceColumns(), (table) => [
  unique('workflow_instance_project_uq').on(table.tenantId, table.projectId, table.id),
  unique('workflow_instance_scope_uq').on(table.tenantId, table.id),
  ...instanceChecks('workflow_instance', table),
  tenantProjectScope(table),
  submitterDefinerPolicy(table),
  stuckReadPolicy(table),
]).enableRLS();

export const grtWorkflowInstance = pgTable('grt_workflow_instance', instanceColumns(), (table) => [
  unique('grt_workflow_instance_project_uq').on(
    table.tenantId,
    table.projectId,
    table.id,
    table.recordType,
    table.recordId,
  ),
  unique('grt_workflow_instance_scope_uq').on(
    table.tenantId,
    table.id,
    table.recordType,
    table.recordId,
  ),
  ...instanceChecks('grt_workflow_instance', table),
  tenantProjectScope(table),
  stuckReadPolicy(table),
  grtClassPolicy(table),
  // pm_grants.grant_step_reviewer_access reads the approval and who decided.
  grtDefinerPolicy(table),
  submitterDefinerPolicy(table),
  ...grtWritePolicies(),
  ...grtCopyReadsOnlyPolicies(table, { type: table.recordType, id: table.recordId }),
]).enableRLS();

export const conWorkflowInstance = pgTable(
  'con_workflow_instance',
  {
    ...instanceColumns(),
    /** The contract the record belongs to; membership of it is the read right (CON). */
    contractId: uuid('contract_id').notNull(),
    /** Amounts and thresholds the module passed. The only place a price may sit (R7). */
    factsCommercial: jsonb('facts_commercial')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (table) => [
    unique('con_workflow_instance_project_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.contractId,
    ),
    unique('con_workflow_instance_scope_uq').on(table.tenantId, table.id, table.contractId),
    ...instanceChecks('con_workflow_instance', table),
    tenantProjectScope(table),
    stuckReadPolicy(table),
    conClassPolicy(table),
  ],
).enableRLS();

const stepColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  instanceId: uuid('instance_id').notNull(),
  stepKey: text('step_key').notNull(),
  stageIndex: integer('stage_index').notNull(),
  cycle: integer('cycle').notNull(),
  /** The template version the step's cycle runs on: a resubmission may move to a newer one. */
  templateVersion: integer('template_version').notNull(),
  status: text('status').notNull().default('pending'),
  /** Users who may act, with the organisation each acts for. Resolved when the step opens (D2). */
  candidates: jsonb('candidates')
    .notNull()
    .default(sql`'[]'::jsonb`),
  /** Who resolved the step's role again, why, and from whom to whom. Append only. */
  reassignments: jsonb('reassignments')
    .notNull()
    .default(sql`'[]'::jsonb`),
  openedAt: timestamp('opened_at', { withTimezone: true }),
  dueAt: timestamp('due_at', { withTimezone: true }),
  outcome: text('outcome'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  remindersFired: integer('reminders_fired').notNull().default(0),
  breachLevel: integer('breach_level').notNull().default(0),
  /** Set when a deemed outcome was withheld because the system was late. */
  deemedWithheldAt: timestamp('deemed_withheld_at', { withTimezone: true }),
  awaitingSince: timestamp('awaiting_since', { withTimezone: true }),
  remainingBusinessMs: bigint('remaining_business_ms', { mode: 'number' }),
  clarifications: jsonb('clarifications')
    .$type<readonly ClarificationEntry[]>()
    .notNull()
    .default([]),
  rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

type StepColumns = Columns<ReturnType<typeof stepColumns>>;

const stepChecks = (prefix: string, table: StepColumns) => [
  check(`${prefix}_reassignments_list`, sql`jsonb_typeof(${table.reassignments}) = 'array'`),
  check(`${prefix}_clarifications_list`, sql`jsonb_typeof(${table.clarifications}) = 'array'`),
  check(`${prefix}_status_valid`, inList(table.status, WORKFLOW_STEP_STATUSES)),
  check(
    `${prefix}_outcome_valid`,
    sql`${table.outcome} is null or ${inList(table.outcome, WORKFLOW_STEP_OUTCOMES)}`,
  ),
  check(
    `${prefix}_decided_has_outcome`,
    sql`(${table.status} = 'decided') = (${table.outcome} is not null)`,
  ),
  check(`${prefix}_cycle_positive`, sql`${table.cycle} >= 1`),
  check(
    `${prefix}_counters_valid`,
    sql`${table.remindersFired} >= 0 and ${table.breachLevel} >= 0`,
  ),
  check(`${prefix}_row_version_positive`, sql`${table.rowVersion} >= 1`),
  // One row per step of a cycle: a resubmission opens new rows under a higher cycle number.
  unique(`${prefix}_cycle_key_uq`).on(table.tenantId, table.instanceId, table.cycle, table.stepKey),
  index(`${prefix}_instance_idx`).on(table.tenantId, table.instanceId, table.cycle),
  // The ball in court reads the open steps of one project; decided steps are the many.
  index(`${prefix}_open_idx`)
    .on(table.tenantId, table.projectId, table.instanceId)
    .where(sql`${table.status} = 'open'`),
];

export const workflowStep = pgTable('workflow_step', stepColumns(), (table) => [
  unique('workflow_step_scope_uq').on(table.tenantId, table.id),
  foreignKey({
    name: 'workflow_step_instance_fk',
    columns: [table.tenantId, table.instanceId],
    foreignColumns: [workflowInstance.tenantId, workflowInstance.id],
  }).onDelete('restrict'),
  unique('workflow_step_identity_uq').on(table.tenantId, table.id, table.instanceId),
  ...stepChecks('workflow_step', table),
  tenantProjectScope(table),
  stuckReadPolicy(table),
]).enableRLS();

export const grtWorkflowStep = pgTable(
  'grt_workflow_step',
  {
    ...stepColumns(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
  },
  (table) => [
    unique('grt_workflow_step_scope_uq').on(table.tenantId, table.id),
    foreignKey({
      name: 'grt_workflow_step_instance_fk',
      columns: [table.tenantId, table.instanceId, table.recordType, table.recordId],
      foreignColumns: [
        grtWorkflowInstance.tenantId,
        grtWorkflowInstance.id,
        grtWorkflowInstance.recordType,
        grtWorkflowInstance.recordId,
      ],
    }).onDelete('restrict'),
    unique('grt_workflow_step_identity_uq').on(
      table.tenantId,
      table.id,
      table.instanceId,
      table.recordType,
      table.recordId,
    ),
    ...stepChecks('grt_workflow_step', table),
    tenantProjectScope(table),
    stuckReadPolicy(table),
    grtClassPolicy(table),
    // pm_grants.grant_step_reviewer_access reads the open step and its organisation.
    grtDefinerPolicy(table),
    ...grtWritePolicies(),
    ...grtCopyReadsOnlyPolicies(table, { type: table.recordType, id: table.recordId }),
  ],
).enableRLS();

export const conWorkflowStep = pgTable(
  'con_workflow_step',
  { ...stepColumns(), contractId: uuid('contract_id').notNull() },
  (table) => [
    unique('con_workflow_step_scope_uq').on(table.tenantId, table.id),
    foreignKey({
      name: 'con_workflow_step_instance_fk',
      columns: [table.tenantId, table.instanceId, table.contractId],
      foreignColumns: [
        conWorkflowInstance.tenantId,
        conWorkflowInstance.id,
        conWorkflowInstance.contractId,
      ],
    }).onDelete('restrict'),
    unique('con_workflow_step_identity_uq').on(
      table.tenantId,
      table.id,
      table.instanceId,
      table.contractId,
    ),
    ...stepChecks('con_workflow_step', table),
    tenantProjectScope(table),
    stuckReadPolicy(table),
    conClassPolicy(table),
  ],
).enableRLS();

/**
 * Decisions are append-only (ADR-0014 D7): who, what outcome, when, whether text and a
 * signature exist, and the comment. A commercial instance keeps its rows in the CON family, so its
 * comments are read by the contract's parties only. Form data is not stored yet. A
 * trigger in the migration refuses UPDATE and DELETE for every role, and the application role
 * holds INSERT and SELECT only.
 */
const decisionColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  instanceId: uuid('instance_id').notNull(),
  stepId: uuid('step_id').notNull(),
  stepKey: text('step_key').notNull(),
  cycle: integer('cycle').notNull(),
  /** Null only for the system's `deemed_accepted`. */
  actorId: uuid('actor_id'),
  actingForUserId: uuid('acting_for_user_id'),
  /** The organisation the actor decided for; null with a null actor. */
  actorOrganisationId: uuid('actor_organisation_id'),
  outcome: text('outcome').notNull(),
  hasText: boolean('has_text').notNull().default(false),
  /** Why, in the decider's words. As visible as the row, and as fixed. */
  comment: text('comment'),
  signatureEventId: uuid('signature_event_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
});

type DecisionColumns = Columns<ReturnType<typeof decisionColumns>>;

const decisionChecks = (prefix: string, table: DecisionColumns) => [
  check(`${prefix}_outcome_valid`, inList(table.outcome, WORKFLOW_STEP_OUTCOMES)),
  check(
    `${prefix}_actor_organisation`,
    sql`(${table.actorId} is null) = (${table.actorOrganisationId} is null)`,
  ),
  check(
    `${prefix}_system_iff_deemed`,
    sql`(${table.actorId} is null) = (${table.outcome} = 'deemed_accepted')`,
  ),
  check(`${prefix}_cycle_positive`, sql`${table.cycle} >= 1`),
  check(
    `${prefix}_comment_length`,
    sql`${table.comment} is null or (${table.hasText} and char_length(${table.comment}) between 1 and 4000)`,
  ),
  // A step is decided once: the unique key is what makes a double decision impossible even by a race.
  uniqueIndex(`${prefix}_step_uq`).on(table.tenantId, table.stepId),
  // A signature event signs one decision: a replay of it on another step is refused at the database.
  uniqueIndex(`${prefix}_signature_uq`)
    .on(table.tenantId, table.signatureEventId)
    .where(sql`${table.signatureEventId} is not null`),
  index(`${prefix}_instance_idx`).on(table.tenantId, table.instanceId, table.decidedAt),
];

export const workflowDecision = pgTable('workflow_decision', decisionColumns(), (table) => [
  foreignKey({
    name: 'workflow_decision_step_fk',
    columns: [table.tenantId, table.stepId, table.instanceId],
    foreignColumns: [workflowStep.tenantId, workflowStep.id, workflowStep.instanceId],
  }).onDelete('restrict'),
  ...decisionChecks('workflow_decision', table),
  tenantProjectScope(table),
]).enableRLS();

export const grtWorkflowDecision = pgTable(
  'grt_workflow_decision',
  {
    ...decisionColumns(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'grt_workflow_decision_step_fk',
      columns: [table.tenantId, table.stepId, table.instanceId, table.recordType, table.recordId],
      foreignColumns: [
        grtWorkflowStep.tenantId,
        grtWorkflowStep.id,
        grtWorkflowStep.instanceId,
        grtWorkflowStep.recordType,
        grtWorkflowStep.recordId,
      ],
    }).onDelete('restrict'),
    ...decisionChecks('grt_workflow_decision', table),
    tenantProjectScope(table),
    grtClassPolicy(table),
    // pm_grants.grant_step_reviewer_access reads the approval and who decided.
    grtDefinerPolicy(table),
    ...grtWritePolicies(),
    ...grtCopyReadsOnlyPolicies(table, { type: table.recordType, id: table.recordId }),
    grtInternalDecisionPolicy(table, { type: table.recordType, id: table.recordId }),
  ],
).enableRLS();

export const conWorkflowDecision = pgTable(
  'con_workflow_decision',
  { ...decisionColumns(), contractId: uuid('contract_id').notNull() },
  (table) => [
    foreignKey({
      name: 'con_workflow_decision_step_fk',
      columns: [table.tenantId, table.stepId, table.instanceId, table.contractId],
      foreignColumns: [
        conWorkflowStep.tenantId,
        conWorkflowStep.id,
        conWorkflowStep.instanceId,
        conWorkflowStep.contractId,
      ],
    }).onDelete('restrict'),
    ...decisionChecks('con_workflow_decision', table),
    tenantProjectScope(table),
    conClassPolicy(table),
  ],
).enableRLS();
